import crypto from 'node:crypto';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { getMySqlPool } from '@/lib/db';
import { ABMATO_PROPERTIES } from '@/data/properties';

export interface FlutterwaveSettlementInput {
  paymentReference: string;
  transactionId?: string | null;
  bookingReference?: string | null;
  unitId?: string | null;
  amountNGN: number;
  currency?: string;
  channel?: string | null;
  gatewayStatus?: 'SUCCESS' | 'FAILED';
  source: 'WEBHOOK' | 'VERIFY_CALLBACK';
  guestName?: string | null;
  guestEmail?: string | null;
  location?: string | null;
}

export interface FlutterwaveSettlementResult {
  settled: boolean;
  alreadySettled: boolean;
  bookingReference: string | null;
  bookingStatus: string | null;
  ledgerInserted: boolean;
  error?: string;
}

async function resolveValidUnitId(
  conn: {
    query: <T extends RowDataPacket[]>(
      sql: string,
      params?: unknown[]
    ) => Promise<[T, unknown]>;
  },
  location?: string | null,
  preferredUnitId?: string | null
): Promise<string> {
  if (preferredUnitId?.trim()) {
    const trimmedUnitId = preferredUnitId.trim();
    const [exactRows] = await conn.query<RowDataPacket[]>(
      `SELECT id FROM property_units WHERE id = ? LIMIT 1`,
      [trimmedUnitId]
    );
    if (exactRows.length > 0 && exactRows[0].id) {
      return String(exactRows[0].id);
    }
  }

  const candidateIds = ABMATO_PROPERTIES.map((u) => u.id).filter(Boolean);

  if (location?.trim()) {
    const locLower = location.trim().toLowerCase();
    const locCandidateIds = ABMATO_PROPERTIES.filter(
      (u) => u.location.toLowerCase() === locLower
    ).map((u) => u.id);

    if (locCandidateIds.length > 0) {
      const placeholders = locCandidateIds.map(() => '?').join(', ');
      const [rows] = await conn.query<RowDataPacket[]>(
        `SELECT id FROM property_units WHERE id IN (${placeholders}) ORDER BY id ASC LIMIT 1`,
        locCandidateIds
      );
      if (rows.length > 0 && rows[0].id) {
        return String(rows[0].id);
      }
    }

    try {
      const [propRows] = await conn.query<RowDataPacket[]>(
        `SELECT pu.id
         FROM property_units pu
         JOIN properties p ON p.id = pu.property_id
         WHERE LOWER(p.location) = ?
         ORDER BY pu.id ASC
         LIMIT 1`,
        [locLower]
      );
      if (propRows.length > 0 && propRows[0].id) {
        return String(propRows[0].id);
      }
    } catch {
      // Ignore if properties schema differs and fall back to candidate IDs / first unit
    }
  }

  if (candidateIds.length > 0) {
    const placeholders = candidateIds.map(() => '?').join(', ');
    const [rows] = await conn.query<RowDataPacket[]>(
      `SELECT id FROM property_units WHERE id IN (${placeholders}) ORDER BY id ASC LIMIT 1`,
      candidateIds
    );
    if (rows.length > 0 && rows[0].id) {
      return String(rows[0].id);
    }
  }

  const [fallbackRows] = await conn.query<RowDataPacket[]>(
    `SELECT id FROM property_units ORDER BY id ASC LIMIT 1`
  );
  if (fallbackRows.length > 0 && fallbackRows[0].id) {
    return String(fallbackRows[0].id);
  }

  throw new Error('No property_units rows exist to satisfy fk_bookings_unit.');
}

export async function settleFlutterwavePaymentInMySql(
  input: FlutterwaveSettlementInput
): Promise<FlutterwaveSettlementResult> {
  const db = getMySqlPool();
  if (!db) {
    return {
      settled: false,
      alreadySettled: false,
      bookingReference: input.bookingReference ?? null,
      bookingStatus: null,
      ledgerInserted: false,
      error: 'Database pool unavailable.',
    };
  }

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    const txRef = input.paymentReference.trim();
    const providerRef = input.transactionId?.trim() || txRef;
    const status = input.gatewayStatus ?? 'SUCCESS';
    const currency = (input.currency || 'NGN').toUpperCase();
    const amountNgnRounded = Math.round(Math.max(0, input.amountNGN));
    const amountMinor = amountNgnRounded * 100;

    let bookingId: number | null = null;
    let bookingReference: string | null =
      input.bookingReference?.trim().toUpperCase() || null;
    let currentBookingStatus: string | null = null;

    if (bookingReference) {
      const [rows] = await conn.query<RowDataPacket[]>(
        `SELECT id, booking_reference, status
         FROM bookings
         WHERE booking_reference = ?
         LIMIT 1
         FOR UPDATE`,
        [bookingReference]
      );
      if (rows.length > 0) {
        bookingId = Number(rows[0].id);
        bookingReference = String(rows[0].booking_reference);
        currentBookingStatus = String(rows[0].status);
      }
    }

    if (!bookingId) {
      const [txRows] = await conn.query<RowDataPacket[]>(
        `SELECT pt.booking_id, b.booking_reference, b.status
         FROM payment_transactions pt
         JOIN bookings b ON b.id = pt.booking_id
         WHERE pt.payment_reference = ?
         LIMIT 1
         FOR UPDATE`,
        [txRef]
      );
      if (txRows.length > 0) {
        bookingId = Number(txRows[0].booking_id);
        bookingReference = String(txRows[0].booking_reference);
        currentBookingStatus = String(txRows[0].status);
      }
    }

    if (!bookingId) {
      const refMatch = /ABM-\d{4}-\d+/i.exec(txRef);
      if (refMatch) {
        const [rows] = await conn.query<RowDataPacket[]>(
          `SELECT id, booking_reference, status
           FROM bookings
           WHERE booking_reference = ?
           LIMIT 1
           FOR UPDATE`,
          [refMatch[0].toUpperCase()]
        );
        if (rows.length > 0) {
          bookingId = Number(rows[0].id);
          bookingReference = String(rows[0].booking_reference);
          currentBookingStatus = String(rows[0].status);
        }
      }
    }

    // Backfill a bookings row for verified payments that have no pre-existing hold
    if (!bookingId && status === 'SUCCESS') {
      const resolvedUnitId = await resolveValidUnitId(
        conn,
        input.location,
        input.unitId
      );

      bookingReference =
        bookingReference ||
        `ABM-${new Date().getFullYear()}-${crypto.randomInt(100000, 999999)}`;

      const [insBooking] = await conn.execute<ResultSetHeader>(
        `INSERT INTO bookings (
           booking_reference, unit_id, guest_full_name, guest_email, guest_phone,
           guest_country, check_in, check_out, nights, guests,
           nightly_subtotal_ngn, cleaning_fee_ngn, service_fee_ngn, tax_ngn,
           total_amount_ngn, display_currency, status
         ) VALUES (
           ?, ?, ?, ?, '', 'Nigeria',
           CURDATE(), DATE_ADD(CURDATE(), INTERVAL 1 DAY), 1, 1,
           ?, 0, 0, 0, ?, ?, 'CONFIRMED'
         )`,
        [
          bookingReference,
          resolvedUnitId,
          input.guestName?.trim() || 'Flutterwave Guest',
          input.guestEmail?.trim().toLowerCase() || 'guest@abmatos.com',
          amountNgnRounded,
          amountNgnRounded,
          currency,
        ]
      );

      bookingId = Number(insBooking.insertId);
      currentBookingStatus = 'CONFIRMED';
    }

    let ledgerInserted = false;
    let alreadySettled = false;

    if (bookingId) {
      const [existingFolio] = await conn.query<RowDataPacket[]>(
        `SELECT id
         FROM folio_entries
         WHERE booking_id = ?
           AND entry_type = 'PAYMENT'
           AND provider = 'Flutterwave'
           AND provider_ref = ?
         LIMIT 1`,
        [bookingId, providerRef]
      );

      if (existingFolio.length > 0) {
        alreadySettled = true;
      } else if (status === 'SUCCESS') {
        await conn.execute(
          `INSERT INTO folio_entries (
             booking_id, entry_type, description, amount_minor,
             currency, provider, provider_ref, created_by
           ) VALUES (?, 'PAYMENT', ?, ?, ?, 'Flutterwave', ?, ?)`,
          [
            bookingId,
            `Flutterwave settlement (${txRef})`,
            -Math.abs(amountMinor),
            currency,
            providerRef,
            input.source,
          ]
        );
        ledgerInserted = true;
      }

      const [existingTx] = await conn.query<RowDataPacket[]>(
        `SELECT id, gateway_status
         FROM payment_transactions
         WHERE payment_reference = ?
         LIMIT 1`,
        [txRef]
      );

      if (existingTx.length > 0) {
        const existingStatus = String(existingTx[0].gateway_status || '');
        const nextGatewayStatus =
          existingStatus === 'SUCCESS' && status === 'FAILED'
            ? 'SUCCESS'
            : status;
        await conn.execute(
          `UPDATE payment_transactions
           SET booking_id = COALESCE(?, booking_id),
               gateway = 'Flutterwave',
               currency = ?,
               amount_ngn = ?,
               gateway_status = ?,
               paid_at = COALESCE(paid_at, NOW())
           WHERE id = ?`,
          [
            bookingId,
            currency,
            amountNgnRounded,
            nextGatewayStatus,
            existingTx[0].id,
          ]
        );
      } else {
        await conn.execute(
          `INSERT INTO payment_transactions (
             booking_id, payment_reference, gateway, currency,
             amount_ngn, charged_amount, gateway_status, paid_at
           ) VALUES (?, ?, 'Flutterwave', ?, ?, ?, ?, NOW())`,
          [
            bookingId,
            txRef,
            currency,
            amountNgnRounded,
            input.amountNGN,
            status,
          ]
        );
      }

      if (status === 'SUCCESS') {
        if (
          currentBookingStatus === 'PENDING_HOLD' ||
          currentBookingStatus === 'PENDING_PAYMENT' ||
          !currentBookingStatus
        ) {
          await conn.execute(
            `UPDATE bookings SET status = 'CONFIRMED' WHERE id = ?`,
            [bookingId]
          );
          currentBookingStatus = 'CONFIRMED';
        }

        await conn.execute(
          `UPDATE inventory_calendar
           SET state = 'BOOKED', expires_at = NULL
           WHERE booking_id = ? AND state = 'HELD'`,
          [bookingId]
        );
      }

      if (ledgerInserted) {
        await conn.execute(
          `INSERT INTO outbox_events (event_type, aggregate_type, aggregate_id, payload_json)
           VALUES ('PAYMENT_SETTLED', 'BOOKING', ?, CAST(? AS JSON))`,
          [
            String(bookingId),
            JSON.stringify({
              bookingReference,
              paymentReference: txRef,
              transactionId: providerRef,
              amountNGN: amountNgnRounded,
              currency,
              source: input.source,
            }),
          ]
        );
      }
    }

    await conn.commit();
    return {
      settled: status === 'SUCCESS' && Boolean(bookingId),
      alreadySettled,
      bookingReference,
      bookingStatus: currentBookingStatus,
      ledgerInserted,
      error: bookingId
        ? undefined
        : 'No matching booking row found for settlement.',
    };
  } catch (err) {
    try {
      await conn.rollback();
    } catch {
      // Ignore rollback error
    }
    const message = err instanceof Error ? err.message : 'Settlement failed.';
    console.error('[settleFlutterwavePaymentInMySql] failed:', err);
    return {
      settled: false,
      alreadySettled: false,
      bookingReference: input.bookingReference ?? null,
      bookingStatus: null,
      ledgerInserted: false,
      error: message,
    };
  } finally {
    conn.release();
  }
}