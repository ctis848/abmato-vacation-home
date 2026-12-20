import crypto from 'crypto';
import mysql from 'mysql2/promise';

export interface AddonLineInput {
  code: string;
  title: string;
  quantity: number;
  unitAmountMinor: number;
}

export interface CreateBookingInput {
  idempotencyKey: string;
  bookingRef: string;
  propertyId: string;
  unitId: string;
  ratePlanId: number | null;
  checkInDate: string;  // YYYY-MM-DD
  checkOutDate: string; // YYYY-MM-DD (exclusive)
  adults: number;
  children: number;
  channel: 'DIRECT_WEB' | 'CONCIERGE' | 'BOOKING_COM' | 'AIRBNB' | 'EXPEDIA' | 'ICAL';
  externalRef?: string | null;
  displayCurrency: string;
  fxRateToBase: number;     // e.g. 1 for NGN, or USD->NGN rate
  nightlyRateMinor: number; // in base currency (NGN)
  taxRateBps: number;
  serviceChargeBps: number;
  discountMinor?: number;
  addons?: AddonLineInput[];
  guest: {
    fullName: string;
    email?: string | null;
    phone?: string | null;
    nationality?: string | null;
  };
  actorEmail: string;
  holdMinutes?: number; // e.g. 15 for pending payment hold; 0 for immediate confirm
}

function enumerateStayDates(checkIn: string, checkOut: string): string[] {
  const dates: string[] = [];
  const start = new Date(`${checkIn}T00:00:00Z`);
  const end = new Date(`${checkOut}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
    throw new Error('INVALID_DATE_RANGE');
  }
  for (let d = new Date(start); d < end; d.setUTCDate(d.getUTCDate() + 1)) {
    dates.push(d.toISOString().slice(0, 10));
  }
  return dates;
}

function hashInput(input: CreateBookingInput): string {
  return crypto.createHash('sha256').update(JSON.stringify(input)).digest('hex');
}

export async function createBookingTransaction(
  pool: mysql.Pool,
  input: CreateBookingInput
) {
  const stayDates = enumerateStayDates(input.checkInDate, input.checkOutDate);
  const nights = stayDates.length;
  const requestHash = hashInput(input);
  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();

    // 1. Idempotency check
    const [existingKeys] = await conn.query<mysql.RowDataPacket[]>(
      `SELECT request_hash, response_status, response_json
       FROM idempotency_keys
       WHERE idempotency_key = ? AND expires_at > NOW()
       FOR UPDATE`,
      [input.idempotencyKey]
    );

    if (existingKeys.length > 0) {
      const row = existingKeys[0];
      if (row.request_hash !== requestHash) {
        await conn.rollback();
        return {
          status: 409,
          body: { error: 'Idempotency key reused with a different payload.' },
        };
      }
      await conn.commit();
      const cached =
        typeof row.response_json === 'string'
          ? JSON.parse(row.response_json)
          : row.response_json;
      return { status: Number(row.response_status), body: cached };
    }

    // 2. Expire stale holds on these dates before locking
    await conn.execute(
      `UPDATE inventory_calendar
       SET state = 'AVAILABLE', booking_id = NULL, hold_token = NULL, expires_at = NULL
       WHERE unit_id = ?
         AND stay_date IN (${stayDates.map(() => '?').join(', ')})
         AND state = 'HELD'
         AND expires_at IS NOT NULL
         AND expires_at <= NOW()`,
      [input.unitId, ...stayDates]
    );

    // 3. Lock existing rows for the requested stay dates
    const [lockedRows] = await conn.query<mysql.RowDataPacket[]>(
      `SELECT stay_date, state, booking_id
       FROM inventory_calendar
       WHERE unit_id = ?
         AND stay_date IN (${stayDates.map(() => '?').join(', ')})
       FOR UPDATE`,
      [input.unitId, ...stayDates]
    );

    for (const r of lockedRows) {
      if (r.state !== 'AVAILABLE') {
        await conn.rollback();
        return {
          status: 409,
          body: {
            error: `Unit is not available on ${String(r.stay_date).slice(0, 10)} (state: ${r.state}).`,
          },
        };
      }
    }

    // 4. Upsert guest profile
    let guestId: number;
    if (input.guest.email) {
      const [guests] = await conn.query<mysql.RowDataPacket[]>(
        'SELECT id FROM guest_profiles WHERE email = ? LIMIT 1',
        [input.guest.email.trim().toLowerCase()]
      );
      if (guests.length > 0) {
        guestId = Number(guests[0].id);
      } else {
        const [insGuest] = await conn.execute<mysql.ResultSetHeader>(
          `INSERT INTO guest_profiles (full_name, email, phone, nationality)
           VALUES (?, ?, ?, ?)`,
          [
            input.guest.fullName.trim(),
            input.guest.email.trim().toLowerCase(),
            input.guest.phone ?? null,
            input.guest.nationality ?? null,
          ]
        );
        guestId = insGuest.insertId;
      }
    } else {
      const [insGuest] = await conn.execute<mysql.ResultSetHeader>(
        `INSERT INTO guest_profiles (full_name, email, phone, nationality)
         VALUES (?, NULL, ?, ?)`,
        [input.guest.fullName.trim(), input.guest.phone ?? null, input.guest.nationality ?? null]
      );
      guestId = insGuest.insertId;
    }

    // 5. Compute immutable totals (minor units, e.g. kobo)
    const roomSubtotalMinor = input.nightlyRateMinor * nights;
    const addons = input.addons ?? [];
    const addonsSubtotalMinor = addons.reduce(
      (sum, item) => sum + Math.max(0, item.quantity) * Math.max(0, item.unitAmountMinor),
      0
    );
    const discountMinor = Math.max(0, input.discountMinor ?? 0);
    const taxableBase = Math.max(0, roomSubtotalMinor + addonsSubtotalMinor - discountMinor);
    const taxMinor = Math.round((taxableBase * input.taxRateBps) / 10_000);
    const serviceChargeMinor = Math.round((taxableBase * input.serviceChargeBps) / 10_000);
    const grandTotalMinor = taxableBase + taxMinor + serviceChargeMinor;

    const holdMinutes = input.holdMinutes ?? 15;
    const status = holdMinutes > 0 ? 'PENDING_HOLD' : 'CONFIRMED';
    const holdToken = crypto.randomUUID();

    // 6. Insert booking
    const [bookingRes] = await conn.execute<mysql.ResultSetHeader>(
      `INSERT INTO bookings (
         booking_ref, property_id, unit_id, rate_plan_id, guest_id,
         channel, external_ref, check_in_date, check_out_date,
         adults, children, status,
         hold_expires_at, currency, created_by
       ) VALUES (
         ?, ?, ?, ?, ?,
         ?, ?, ?, ?,
         ?, ?, ?,
         ${holdMinutes > 0 ? 'DATE_ADD(NOW(), INTERVAL ? MINUTE)' : 'NULL'}, ?, ?
       )`,
      [
        input.bookingRef,
        input.propertyId,
        input.unitId,
        input.ratePlanId,
        guestId,
        input.channel,
        input.externalRef ?? null,
        input.checkInDate,
        input.checkOutDate,
        input.adults,
        input.children,
        status,
        ...(holdMinutes > 0 ? [holdMinutes] : []),
        input.displayCurrency,
        input.actorEmail,
      ]
    );
    const bookingId = bookingRes.insertId;

    // 7. Claim every stay night in inventory_calendar
    const calendarState = holdMinutes > 0 ? 'HELD' : 'BOOKED';
    for (const stayDate of stayDates) {
      await conn.execute(
        `INSERT INTO inventory_calendar
           (unit_id, stay_date, property_id, state, booking_id, hold_token, expires_at)
         VALUES
           (?, ?, ?, ?, ?, ?, ${holdMinutes > 0 ? 'DATE_ADD(NOW(), INTERVAL ? MINUTE)' : 'NULL'})
         ON DUPLICATE KEY UPDATE
           state = VALUES(state),
           booking_id = VALUES(booking_id),
           hold_token = VALUES(hold_token),
           expires_at = VALUES(expires_at)`,
        [
          input.unitId,
          stayDate,
          input.propertyId,
          calendarState,
          bookingId,
          holdToken,
          ...(holdMinutes > 0 ? [holdMinutes] : []),
        ]
      );
    }

    // 8. Save immutable price snapshot
    await conn.execute(
      `INSERT INTO booking_price_snapshots (
         booking_id, base_currency, display_currency, fx_rate_used, nights,
         room_subtotal_minor, addons_subtotal_minor, discount_minor,
         tax_minor, service_charge_minor, grand_total_minor, breakdown_json
       ) VALUES (?, 'NGN', ?, ?, ?, ?, ?, ?, ?, ?, ?, CAST(? AS JSON))`,
      [
        bookingId,
        input.displayCurrency,
        input.fxRateToBase,
        nights,
        roomSubtotalMinor,
        addonsSubtotalMinor,
        discountMinor,
        taxMinor,
        serviceChargeMinor,
        grandTotalMinor,
        JSON.stringify({
          nightlyRateMinor: input.nightlyRateMinor,
          taxRateBps: input.taxRateBps,
          serviceChargeBps: input.serviceChargeBps,
          addons,
        }),
      ]
    );

    // 9. Seed folio entries
    await conn.execute(
      `INSERT INTO folio_entries (booking_id, entry_type, description, amount_minor, currency, created_by)
       VALUES (?, 'ROOM_CHARGE', ?, ?, 'NGN', ?)`,
      [bookingId, `Room stay (${nights} night(s))`, roomSubtotalMinor, input.actorEmail]
    );
    for (const addon of addons) {
      await conn.execute(
        `INSERT INTO folio_entries (booking_id, entry_type, description, amount_minor, currency, created_by)
         VALUES (?, 'ADDON_CHARGE', ?, ?, 'NGN', ?)`,
        [
          bookingId,
          `${addon.title} x${addon.quantity}`,
          addon.quantity * addon.unitAmountMinor,
          input.actorEmail,
        ]
      );
    }

    // 10. Enqueue outbox event
    const responseBody = {
      bookingId,
      bookingRef: input.bookingRef,
      status,
      holdToken,
      nights,
      totals: {
        roomSubtotalMinor,
        addonsSubtotalMinor,
        discountMinor,
        taxMinor,
        serviceChargeMinor,
        grandTotalMinor,
        baseCurrency: 'NGN',
        displayCurrency: input.displayCurrency,
      },
    };

    await conn.execute(
      `INSERT INTO outbox_events (event_type, aggregate_type, aggregate_id, payload_json)
       VALUES ('BOOKING_CREATED', 'BOOKING', ?, CAST(? AS JSON))`,
      [String(bookingId), JSON.stringify(responseBody)]
    );

    // 11. Store idempotency record (24h TTL)
    await conn.execute(
      `INSERT INTO idempotency_keys
         (idempotency_key, scope, request_hash, response_status, response_json, expires_at)
       VALUES (?, 'CREATE_BOOKING', ?, 201, CAST(? AS JSON), DATE_ADD(NOW(), INTERVAL 24 HOUR))`,
      [input.idempotencyKey, requestHash, JSON.stringify(responseBody)]
    );

    await conn.commit();
    return { status: 201, body: responseBody };
  } catch (err) {
    try {
      await conn.rollback();
    } catch {
      // Ignore rollback failure
    }
    throw err;
  } finally {
    conn.release();
  }
}