import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import mysql from 'mysql2/promise';

export interface RecordRefundInput {
  bookingReference: string;
  amountNGN: number;
  currency?: string;
  reason: string;
  refundReference: string;
  actor?: string;
}

export interface RecordRefundResult {
  recorded: boolean;
  alreadyRecorded: boolean;
  bookingId: number | null;
  bookingReference: string;
  refundAmountMinor: number;
  netFolioMinorAfter: number | null;
  error?: string;
}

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

export async function recordRefundFolioEntry(
  input: RecordRefundInput
): Promise<RecordRefundResult> {
  const cleanRef = input.bookingReference.trim().toUpperCase();
  const refundRef = input.refundReference.trim();
  const currency = (input.currency || 'NGN').toUpperCase();
  const refundAmountMinor = Math.round(Math.max(0, input.amountNGN) * 100);

  if (!cleanRef || !refundRef || refundAmountMinor <= 0) {
    return {
      recorded: false,
      alreadyRecorded: false,
      bookingId: null,
      bookingReference: cleanRef,
      refundAmountMinor,
      netFolioMinorAfter: null,
      error: 'bookingReference, refundReference, and positive amountNGN are required.',
    };
  }

  const pool = getDbPool();
  if (!pool) {
    return {
      recorded: false,
      alreadyRecorded: false,
      bookingId: null,
      bookingReference: cleanRef,
      refundAmountMinor,
      netFolioMinorAfter: null,
      error: 'Database is not configured.',
    };
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [bookingRows] = await conn.query<RowDataPacket[]>(
      `SELECT id, status
       FROM bookings
       WHERE booking_reference = ?
       LIMIT 1
       FOR UPDATE`,
      [cleanRef]
    );

    if (bookingRows.length === 0) {
      await conn.rollback();
      return {
        recorded: false,
        alreadyRecorded: false,
        bookingId: null,
        bookingReference: cleanRef,
        refundAmountMinor,
        netFolioMinorAfter: null,
        error: `Booking ${cleanRef} was not found.`,
      };
    }

    const bookingId = Number(bookingRows[0].id);

    const [existingRefund] = await conn.query<RowDataPacket[]>(
      `SELECT id
       FROM folio_entries
       WHERE booking_id = ?
         AND entry_type = 'REFUND'
         AND provider_ref = ?
       LIMIT 1`,
      [bookingId, refundRef]
    );

    const [totalsRows] = await conn.query<RowDataPacket[]>(
      `SELECT
         COALESCE(SUM(CASE WHEN entry_type = 'PAYMENT' THEN ABS(amount_minor) ELSE 0 END), 0) AS total_paid_minor,
         COALESCE(SUM(CASE WHEN entry_type = 'REFUND' THEN ABS(amount_minor) ELSE 0 END), 0) AS total_refunded_minor,
         COALESCE(SUM(amount_minor), 0) AS net_folio_minor
       FROM folio_entries
       WHERE booking_id = ?`,
      [bookingId]
    );

    const totalPaidMinor = Number(totalsRows[0]?.total_paid_minor) || 0;
    const totalRefundedMinor = Number(totalsRows[0]?.total_refunded_minor) || 0;
    const currentNetMinor = Number(totalsRows[0]?.net_folio_minor) || 0;

    if (existingRefund.length > 0) {
      await conn.commit();
      return {
        recorded: true,
        alreadyRecorded: true,
        bookingId,
        bookingReference: cleanRef,
        refundAmountMinor,
        netFolioMinorAfter: currentNetMinor,
      };
    }

    if (totalRefundedMinor + refundAmountMinor > totalPaidMinor) {
      await conn.rollback();
      return {
        recorded: false,
        alreadyRecorded: false,
        bookingId,
        bookingReference: cleanRef,
        refundAmountMinor,
        netFolioMinorAfter: currentNetMinor,
        error: 'Refund amount exceeds settled payments on this folio.',
      };
    }

    await conn.execute<ResultSetHeader>(
      `INSERT INTO folio_entries (
         booking_id, entry_type, description, amount_minor,
         currency, provider, provider_ref, created_by
       ) VALUES (?, 'REFUND', ?, ?, ?, 'Flutterwave', ?, ?)`,
      [
        bookingId,
        `Refund: ${input.reason.trim().slice(0, 220)}`,
        refundAmountMinor,
        currency,
        refundRef,
        input.actor?.trim() || 'FRONT_DESK',
      ]
    );

    await conn.execute<ResultSetHeader>(
      `INSERT INTO outbox_events (event_type, aggregate_type, aggregate_id, payload_json)
       VALUES ('BOOKING_REFUNDED', 'BOOKING', ?, CAST(? AS JSON))`,
      [
        String(bookingId),
        JSON.stringify({
          bookingReference: cleanRef,
          refundReference: refundRef,
          amountNGN: Math.round(refundAmountMinor / 100),
          currency,
          reason: input.reason.trim(),
        }),
      ]
    );

    await conn.commit();

    return {
      recorded: true,
      alreadyRecorded: false,
      bookingId,
      bookingReference: cleanRef,
      refundAmountMinor,
      netFolioMinorAfter: currentNetMinor + refundAmountMinor,
    };
  } catch (err) {
    try {
      await conn.rollback();
    } catch {
      // Ignore rollback error
    }
    console.error('[recordRefundFolioEntry] failed:', err);
    return {
      recorded: false,
      alreadyRecorded: false,
      bookingId: null,
      bookingReference: cleanRef,
      refundAmountMinor,
      netFolioMinorAfter: null,
      error: 'Database error while recording refund.',
    };
  } finally {
    conn.release();
  }
}