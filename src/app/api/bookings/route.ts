import crypto from 'node:crypto';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import mysql from 'mysql2/promise';
import { NextRequest, NextResponse } from 'next/server';
import { ABMATO_PROPERTIES } from '@/data/properties';
import { createMySqlConnection } from '@/lib/db';
import {
  calculateBookingQuote,
  calculateNights,
  convertFromNGN,
  isDateRangeAvailable,
} from '@/lib/pricing';
import { recordPaymentLog } from '@/app/api/payments/log/route';
import {
  BookingRecord,
  BookingStatus,
  CurrencyCode,
  GuestInfo,
  PaymentGateway,
  PropertyUnit,
} from '@/types/booking';

const VALID_GATEWAYS: PaymentGateway[] = ['Flutterwave'];
const VALID_CURRENCIES: CurrencyCode[] = ['NGN', 'USD', 'EUR', 'GBP'];
const HOLD_MINUTES = 15;

type BookingLifecycleStatus = BookingStatus | 'PENDING_HOLD';

const confirmedBookings: BookingRecord[] = [];

let dbPool: mysql.Pool | null = null;

function getDbPool(): mysql.Pool | null {
  const host = process.env.DATABASE_HOST;
  const user = process.env.DATABASE_USER;
  const password = process.env.DATABASE_PASSWORD;
  const database = process.env.DATABASE_NAME;
  if (!host || !user || !database) return null;

  if (!dbPool) {
    dbPool = mysql.createPool({
      host,
      port: Number(process.env.DATABASE_PORT || 3306),
      user,
      password,
      database,
      waitForConnections: true,
      connectionLimit: 5,
      ssl:
        process.env.DATABASE_SSL === 'true'
          ? { rejectUnauthorized: false }
          : undefined,
    });
  }
  return dbPool;
}

interface CreateBookingRequestBody {
  unitId?: string;
  checkIn?: string;
  checkOut?: string;
  guests?: number;
  gateway?: PaymentGateway;
  paymentReference?: string;
  currency?: CurrencyCode;
  displayCurrency?: CurrencyCode;
  bookingSource?: 'INITIAL_BOOKING' | 'WALK_IN';
  guest?: Partial<GuestInfo>;
}

interface MySqlBookingRow extends RowDataPacket {
  booking_reference: string;
  unit_id: string;
  guest_full_name: string;
  guest_email: string;
  guest_phone: string;
  guest_country: string;
  special_requests: string | null;
  check_in: string | Date;
  check_out: string | Date;
  nights: number;
  guests: number;
  nightly_subtotal_ngn: number;
  cleaning_fee_ngn: number;
  service_fee_ngn: number;
  tax_ngn: number;
  total_amount_ngn: number;
  status: BookingLifecycleStatus;
  created_at: string | Date;
  payment_reference: string | null;
  gateway: PaymentGateway | null;
}

function toRecordBookingStatus(status: BookingLifecycleStatus): BookingStatus {
  if (status === 'PENDING_HOLD') return 'PENDING_PAYMENT';
  if (
    status === 'CONFIRMED' ||
    status === 'CANCELLED' ||
    status === 'COMPLETED' ||
    status === 'PENDING_PAYMENT'
  ) {
    return status;
  }
  return 'PENDING_PAYMENT';
}

function enumerateStayDates(checkIn: string, checkOut: string): string[] {
  const dates: string[] = [];
  const start = new Date(`${checkIn}T00:00:00Z`);
  const end = new Date(`${checkOut}T00:00:00Z`);
  for (let d = new Date(start); d < end; d.setUTCDate(d.getUTCDate() + 1)) {
    dates.push(d.toISOString().slice(0, 10));
  }
  return dates;
}

function getEffectiveUnitAvailability(unit: PropertyUnit): PropertyUnit {
  const bookedRanges = confirmedBookings
    .filter(
      (b) =>
        b.unit.id === unit.id &&
        (b.status === 'CONFIRMED' || b.status === 'PENDING_PAYMENT')
    )
    .map((b) => ({
      checkIn: b.quote.checkIn,
      checkOut: b.quote.checkOut,
    }));

  return {
    ...unit,
    blockedDateRanges: [...unit.blockedDateRanges, ...bookedRanges],
  };
}

function mapBookingRows(rows: MySqlBookingRow[]): BookingRecord[] {
  if (!Array.isArray(rows)) return [];

  const mapped: BookingRecord[] = [];
  for (const rawRow of rows) {
    const unit = ABMATO_PROPERTIES.find((item) => item.id === rawRow.unit_id);
    if (!unit) continue;

    mapped.push({
      bookingReference: rawRow.booking_reference,
      unit,
      guest: {
        fullName: rawRow.guest_full_name,
        email: rawRow.guest_email,
        phone: rawRow.guest_phone,
        country: rawRow.guest_country || 'Nigeria',
        specialRequests: rawRow.special_requests ?? undefined,
      },
      quote: {
        unitId: unit.id,
        checkIn: String(rawRow.check_in).slice(0, 10),
        checkOut: String(rawRow.check_out).slice(0, 10),
        nights: Number(rawRow.nights),
        guests: Number(rawRow.guests),
        nightlySubtotalNGN: Number(rawRow.nightly_subtotal_ngn),
        cleaningFeeNGN: Number(rawRow.cleaning_fee_ngn),
        serviceFeeNGN: Number(rawRow.service_fee_ngn),
        taxNGN: Number(rawRow.tax_ngn),
        totalAmountNGN: Number(rawRow.total_amount_ngn),
      },
      gateway: 'Flutterwave',
      paymentReference:
        rawRow.payment_reference || `FLW-${rawRow.booking_reference}`,
      status: toRecordBookingStatus(rawRow.status),
      createdAt:
        rawRow.created_at instanceof Date
          ? rawRow.created_at.toISOString()
          : String(rawRow.created_at),
    });
  }

  return mapped;
}

async function fetchBookingsFromMySql(): Promise<BookingRecord[]> {
  const querySql = `SELECT
    b.booking_reference, b.unit_id, b.guest_full_name, b.guest_email,
    b.guest_phone, b.guest_country, b.special_requests, b.check_in,
    b.check_out, b.nights, b.guests, b.nightly_subtotal_ngn,
    b.cleaning_fee_ngn, b.service_fee_ngn, b.tax_ngn, b.total_amount_ngn,
    b.status, b.created_at,
    pt.payment_reference, pt.gateway
  FROM bookings b
  LEFT JOIN payment_transactions pt ON pt.booking_id = b.id
  ORDER BY b.id DESC
  LIMIT 200`;

  const pool = getDbPool();
  if (pool) {
    try {
      const [rows] = await pool.query<MySqlBookingRow[]>(querySql);
      return mapBookingRows(rows);
    } catch {
      return [];
    }
  }

  const connection = await createMySqlConnection();
  if (!connection) {
    return [];
  }

  try {
    const [rows] = await connection.execute<MySqlBookingRow[]>(querySql);
    return mapBookingRows(rows);
  } catch {
    return [];
  } finally {
    await connection.end();
  }
}

async function getMergedBookings(): Promise<BookingRecord[]> {
  const dbBookings = await fetchBookingsFromMySql();
  const byRef = new Map<string, BookingRecord>();

  for (const b of confirmedBookings) {
    byRef.set(b.bookingReference.toUpperCase(), b);
  }
  for (const b of dbBookings) {
    byRef.set(b.bookingReference.toUpperCase(), b);
  }

  return Array.from(byRef.values()).sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt)
  );
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const reference = searchParams.get('reference')?.trim();
  const email = searchParams.get('email')?.trim();
  const allBookings = await getMergedBookings();

  if (reference) {
    const refLower = reference.toLowerCase();
    const match = allBookings.find(
      (b) =>
        b.bookingReference.toLowerCase() === refLower ||
        b.paymentReference.toLowerCase() === refLower
    );
    if (!match) {
      return NextResponse.json(
        { error: `No booking found for reference ${reference}.` },
        { status: 404 }
      );
    }
    return NextResponse.json({ booking: match }, { status: 200 });
  }

  if (email) {
    const matches = allBookings.filter(
      (b) => b.guest.email.toLowerCase() === email.toLowerCase()
    );
    return NextResponse.json(
      {
        count: matches.length,
        bookings: matches,
      },
      { status: 200 }
    );
  }

  return NextResponse.json(
    {
      count: allBookings.length,
      bookings: allBookings,
    },
    { status: 200 }
  );
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as CreateBookingRequestBody;

    const unitId = body.unitId?.trim();
    const checkIn = body.checkIn?.trim() ?? '';
    const checkOut = body.checkOut?.trim() ?? '';
    const guests = Number(body.guests ?? 0);
    const gateway: PaymentGateway =
      body.gateway && VALID_GATEWAYS.includes(body.gateway)
        ? body.gateway
        : 'Flutterwave';
    const rawCurrency = body.displayCurrency ?? body.currency;
    const displayCurrency: CurrencyCode =
      rawCurrency && VALID_CURRENCIES.includes(rawCurrency)
        ? rawCurrency
        : 'NGN';
    const bookingSource: 'INITIAL_BOOKING' | 'WALK_IN' =
      body.bookingSource === 'WALK_IN' ? 'WALK_IN' : 'INITIAL_BOOKING';

    if (!unitId) {
      return NextResponse.json(
        { error: 'Property unit ID is required.' },
        { status: 400 }
      );
    }

    const baseUnit = ABMATO_PROPERTIES.find((item) => item.id === unitId);
    if (!baseUnit) {
      return NextResponse.json(
        { error: 'Selected room or vacation apartment does not exist.' },
        { status: 404 }
      );
    }

    if (!Number.isInteger(guests) || guests < 1 || guests > baseUnit.maxGuests) {
      return NextResponse.json(
        { error: `Guest count must be between 1 and ${baseUnit.maxGuests}.` },
        { status: 400 }
      );
    }

    const nights = calculateNights(checkIn, checkOut);
    if (nights <= 0) {
      return NextResponse.json(
        {
          error:
            'Check-out date must be at least 1 night after check-in date.',
        },
        { status: 400 }
      );
    }

    const fullName = body.guest?.fullName?.trim() ?? '';
    const email = body.guest?.email?.trim() ?? '';
    const phone = body.guest?.phone?.trim() ?? '';
    const country = body.guest?.country?.trim() || 'Nigeria';
    const specialRequests = body.guest?.specialRequests?.trim() || undefined;

    if (!fullName || !email || !phone) {
      return NextResponse.json(
        {
          error:
            'Guest full name, email address, and phone number are required.',
        },
        { status: 400 }
      );
    }

    const quote = calculateBookingQuote(baseUnit, checkIn, checkOut, guests);
    const stayDates = enumerateStayDates(checkIn, checkOut);
    const now = new Date();
    const randomSuffix = Math.floor(100000 + Math.random() * 900000);
    const bookingReference = `ABM-${now.getFullYear()}-${randomSuffix}`;
    const paymentReference =
      body.paymentReference?.trim() ||
      `${gateway.toUpperCase()}-TX-${randomSuffix}`;

    const initialStatus: BookingLifecycleStatus =
      bookingSource === 'WALK_IN' ? 'CONFIRMED' : 'PENDING_HOLD';

    const pool = getDbPool();
    if (!pool) {
      const unitWithLiveLocks = getEffectiveUnitAvailability(baseUnit);
      const availability = isDateRangeAvailable(
        unitWithLiveLocks,
        checkIn,
        checkOut
      );
      if (!availability.available) {
        return NextResponse.json(
          {
            error:
              availability.reason || 'Selected dates are no longer available.',
          },
          { status: 409 }
        );
      }

      const fallbackRecord: BookingRecord = {
        bookingReference,
        unit: baseUnit,
        guest: {
          fullName,
          email,
          phone,
          country,
          specialRequests,
        },
        quote,
        gateway,
        paymentReference,
        status: toRecordBookingStatus(initialStatus),
        createdAt: now.toISOString(),
      };
      confirmedBookings.unshift(fallbackRecord);

      return NextResponse.json(
        {
          message:
            initialStatus === 'CONFIRMED'
              ? 'Walk-in reservation confirmed (memory fallback).'
              : 'Reservation hold created; awaiting payment settlement (memory fallback).',
          persistedToDatabase: false,
          booking: fallbackRecord,
        },
        { status: 201 }
      );
    }

    const headerKey = request.headers.get('idempotency-key')?.trim();
    const idempotencyKey =
      headerKey ||
      crypto
        .createHash('sha256')
        .update(
          JSON.stringify({
            unitId: baseUnit.id,
            checkIn,
            checkOut,
            guests,
            email: email.toLowerCase(),
            bookingSource,
          })
        )
        .digest('hex');

    const requestHash = crypto
      .createHash('sha256')
      .update(
        JSON.stringify({
          unitId: baseUnit.id,
          checkIn,
          checkOut,
          guests,
          displayCurrency,
          bookingSource,
          email: email.toLowerCase(),
        })
      )
      .digest('hex');

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();

      // 1. Idempotency guard
      const [existingKeys] = await conn.query<RowDataPacket[]>(
        `SELECT request_hash, response_status, response_json
         FROM idempotency_keys
         WHERE idempotency_key = ? AND expires_at > NOW()
         FOR UPDATE`,
        [idempotencyKey]
      );

      if (existingKeys.length > 0) {
        const row = existingKeys[0];
        if (row.request_hash !== requestHash) {
          await conn.rollback();
          return NextResponse.json(
            { error: 'Idempotency key reused with a different payload.' },
            { status: 409 }
          );
        }
        await conn.commit();
        const cached =
          typeof row.response_json === 'string'
            ? JSON.parse(row.response_json)
            : row.response_json;
        return NextResponse.json(cached, { status: Number(row.response_status) });
      }

      // 2. Expire stale holds on target dates, then lock rows
      const placeholders = stayDates.map(() => '?').join(', ');
      await conn.execute(
        `UPDATE inventory_calendar
         SET state = 'AVAILABLE', booking_id = NULL, hold_token = NULL, expires_at = NULL
         WHERE unit_id = ?
           AND stay_date IN (${placeholders})
           AND state = 'HELD'
           AND expires_at IS NOT NULL
           AND expires_at <= NOW()`,
        [baseUnit.id, ...stayDates]
      );

      const [lockedRows] = await conn.query<RowDataPacket[]>(
        `SELECT stay_date, state
         FROM inventory_calendar
         WHERE unit_id = ? AND stay_date IN (${placeholders})
         FOR UPDATE`,
        [baseUnit.id, ...stayDates]
      );

      for (const r of lockedRows) {
        if (r.state !== 'AVAILABLE') {
          await conn.rollback();
          return NextResponse.json(
            {
              error: `Unit is not available on ${String(r.stay_date).slice(
                0,
                10
              )} (${r.state}).`,
            },
            { status: 409 }
          );
        }
      }

      // 3. Upsert guest profile
      const normalizedEmail = email.toLowerCase();
      const [existingGuests] = await conn.query<RowDataPacket[]>(
        `SELECT id FROM guest_profiles WHERE email = ? LIMIT 1`,
        [normalizedEmail]
      );
      let guestId: number;
      if (existingGuests.length > 0) {
        guestId = Number(existingGuests[0].id);
      } else {
        const [insGuest] = await conn.execute<ResultSetHeader>(
          `INSERT INTO guest_profiles (full_name, email, phone, nationality)
           VALUES (?, ?, ?, ?)`,
          [fullName, normalizedEmail, phone, country]
        );
        guestId = insGuest.insertId;
      }

      // 4. Insert booking aligned with existing MySQL columns
      const [insertBookingResult] = await conn.execute<ResultSetHeader>(
        `INSERT INTO bookings (
          booking_reference, unit_id, guest_full_name, guest_email, guest_phone,
          guest_country, special_requests, check_in, check_out, nights, guests,
          nightly_subtotal_ngn, cleaning_fee_ngn, service_fee_ngn, tax_ngn,
          total_amount_ngn, display_currency, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          bookingReference,
          baseUnit.id,
          fullName,
          email,
          phone,
          country,
          specialRequests ?? null,
          checkIn,
          checkOut,
          nights,
          guests,
          quote.nightlySubtotalNGN,
          quote.cleaningFeeNGN,
          quote.serviceFeeNGN,
          quote.taxNGN,
          quote.totalAmountNGN,
          displayCurrency,
          initialStatus,
        ]
      );
      const bookingId = insertBookingResult.insertId;

      // 5. Claim stay dates in inventory_calendar
      const calendarState = initialStatus === 'CONFIRMED' ? 'BOOKED' : 'HELD';
      const holdToken = crypto.randomUUID();
      for (const stayDate of stayDates) {
        await conn.execute(
          `INSERT INTO inventory_calendar
             (unit_id, stay_date, property_id, state, booking_id, hold_token, expires_at)
           VALUES
             (?, ?, ?, ?, ?, ?, ${
               calendarState === 'HELD'
                 ? 'DATE_ADD(NOW(), INTERVAL ? MINUTE)'
                 : 'NULL'
             })
           ON DUPLICATE KEY UPDATE
             state = VALUES(state),
             booking_id = VALUES(booking_id),
             hold_token = VALUES(hold_token),
             expires_at = VALUES(expires_at)`,
          [
            baseUnit.id,
            stayDate,
            baseUnit.propertyId || baseUnit.location,
            calendarState,
            bookingId,
            holdToken,
            ...(calendarState === 'HELD' ? [HOLD_MINUTES] : []),
          ]
        );
      }

      // 6. Save immutable price snapshot
      const chargedAmount = convertFromNGN(
        quote.totalAmountNGN,
        displayCurrency
      );
      const fxRateUsed =
        quote.totalAmountNGN > 0 ? chargedAmount / quote.totalAmountNGN : 1;

      await conn.execute(
        `INSERT INTO booking_price_snapshots (
          booking_id, base_currency, display_currency, fx_rate_used, nights,
          room_subtotal_minor, addons_subtotal_minor, discount_minor,
          tax_minor, service_charge_minor, grand_total_minor, breakdown_json
        ) VALUES (?, 'NGN', ?, ?, ?, ?, 0, 0, ?, ?, ?, CAST(? AS JSON))`,
        [
          bookingId,
          displayCurrency,
          fxRateUsed,
          nights,
          Math.round(quote.nightlySubtotalNGN * 100),
          Math.round(quote.taxNGN * 100),
          Math.round(quote.serviceFeeNGN * 100),
          Math.round(quote.totalAmountNGN * 100),
          JSON.stringify({
            guestId,
            cleaningFeeNGN: quote.cleaningFeeNGN,
            serviceFeeNGN: quote.serviceFeeNGN,
            taxNGN: quote.taxNGN,
          }),
        ]
      );

      // 7. Seed ROOM_CHARGE folio row
      await conn.execute(
        `INSERT INTO folio_entries (
          booking_id, entry_type, description, amount_minor, currency, created_by
        ) VALUES (?, 'ROOM_CHARGE', ?, ?, 'NGN', ?)`,
        [
          bookingId,
          `Room stay (${nights} night(s))`,
          Math.round(quote.nightlySubtotalNGN * 100),
          bookingSource,
        ]
      );

      // 8. Record payment_transactions row
      const txStatus = initialStatus === 'CONFIRMED' ? 'SUCCESS' : 'PENDING';
      await conn.execute(
        `INSERT INTO payment_transactions (
          booking_id, payment_reference, gateway, currency,
          amount_ngn, charged_amount, gateway_status
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          bookingId,
          paymentReference,
          gateway,
          displayCurrency,
          quote.totalAmountNGN,
          chargedAmount,
          txStatus,
        ]
      );

      const record: BookingRecord = {
        bookingReference,
        unit: baseUnit,
        guest: {
          fullName,
          email,
          phone,
          country,
          specialRequests,
        },
        quote,
        gateway,
        paymentReference,
        status: toRecordBookingStatus(initialStatus),
        createdAt: now.toISOString(),
      };

      const responsePayload = {
        message:
          initialStatus === 'CONFIRMED'
            ? 'Walk-in reservation confirmed and payment recorded.'
            : 'Reservation hold created; awaiting payment settlement.',
        persistedToDatabase: true,
        holdExpiresInMinutes: initialStatus === 'PENDING_HOLD' ? HOLD_MINUTES : 0,
        booking: record,
      };

      // 9. Enqueue outbox event + persist idempotency response
      await conn.execute(
        `INSERT INTO outbox_events (event_type, aggregate_type, aggregate_id, payload_json)
         VALUES ('BOOKING_CREATED', 'BOOKING', ?, CAST(? AS JSON))`,
        [
          String(bookingId),
          JSON.stringify({
            bookingReference,
            paymentReference,
            status: initialStatus,
          }),
        ]
      );

      await conn.execute(
        `INSERT INTO idempotency_keys
           (idempotency_key, scope, request_hash, response_status, response_json, expires_at)
         VALUES (?, 'CREATE_BOOKING', ?, 201, CAST(? AS JSON), DATE_ADD(NOW(), INTERVAL 24 HOUR))`,
        [idempotencyKey, requestHash, JSON.stringify(responsePayload)]
      );

      await conn.commit();

      const existingIdx = confirmedBookings.findIndex(
        (b) =>
          b.bookingReference.toUpperCase() === bookingReference.toUpperCase() ||
          b.paymentReference.toLowerCase() === paymentReference.toLowerCase()
      );
      if (existingIdx >= 0) {
        confirmedBookings[existingIdx] = record;
      } else {
        confirmedBookings.unshift(record);
      }

      recordPaymentLog({
        id: `PAYLOG-${crypto.randomUUID()}`,
        paymentReference,
        bookingReference,
        source: bookingSource,
        gateway: 'Flutterwave',
        channel: 'Hosted Checkout',
        amountNGN: Math.round(quote.totalAmountNGN),
        currency: displayCurrency,
        status: initialStatus === 'CONFIRMED' ? 'SUCCESS' : 'PENDING',
        guestName: fullName,
        guestEmail: email,
        location: baseUnit.location,
        recordedAt: now.toISOString(),
      });

      return NextResponse.json(responsePayload, { status: 201 });
    } catch (err) {
      try {
        await conn.rollback();
      } catch {
        // Ignore rollback error
      }
      console.error('[api/bookings] POST transaction failed:', err);
      return NextResponse.json(
        { error: 'Unable to create booking due to a database error.' },
        { status: 500 }
      );
    } finally {
      conn.release();
    }
  } catch {
    return NextResponse.json(
      { error: 'Invalid booking request payload.' },
      { status: 400 }
    );
  }
}