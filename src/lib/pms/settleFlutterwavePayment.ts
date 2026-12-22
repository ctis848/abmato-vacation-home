import type { RowDataPacket } from 'mysql2/promise';
import { getMySqlPool } from '@/lib/db';

export interface FlutterwaveSettlementInput {
  paymentReference: string;
  transactionId?: string | null;
  bookingReference?: string | null;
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
    const amountMinor = Math.round(Math.max(0, input.amountNGN) * 100);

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
           SET gateway = 'Flutterwave',
               currency = ?,
               amount_ngn = ?,
               gateway_status = ?
           WHERE id = ?`,
          [currency, Math.round(input.amountNGN), nextGatewayStatus, existingTx[0].id]
        );
      } else {
        await conn.execute(
          `INSERT INTO payment_transactions (
             booking_id, payment_reference, gateway, currency,
             amount_ngn, charged_amount, gateway_status
           ) VALUES (?, ?, 'Flutterwave', ?, ?, ?, ?)`,
          [
            bookingId,
            txRef,
            currency,
            Math.round(input.amountNGN),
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
              amountNGN: Math.round(input.amountNGN),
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
      error: bookingId ? undefined : 'No matching booking row found for settlement.',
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