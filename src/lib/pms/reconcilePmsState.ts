import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import mysql from 'mysql2/promise';

export interface ReconciliationDriftItem {
  bookingId: number;
  bookingReference: string;
  status: string;
  snapshotTotalMinor: number;
  chargesMinor: number;
  paymentsMinor: number;
  netFolioMinor: number;
  expectedBalanceMinor: number;
  driftMinor: number;
}

export interface ReconciliationSummary {
  expiredCalendarRows: number;
  expiredBookings: number;
  checkedBookings: number;
  driftedBookings: number;
  drifts: ReconciliationDriftItem[];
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

export async function reconcilePmsState(options?: {
  limit?: number;
  dryRun?: boolean;
}): Promise<ReconciliationSummary> {
  const limit = Math.min(Math.max(options?.limit ?? 100, 1), 500);
  const dryRun = Boolean(options?.dryRun);

  const pool = getDbPool();
  if (!pool) {
    return {
      expiredCalendarRows: 0,
      expiredBookings: 0,
      checkedBookings: 0,
      driftedBookings: 0,
      drifts: [],
    };
  }

  let expiredCalendarRows = 0;
  let expiredBookings = 0;

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [expiredHoldBookings] = await conn.query<RowDataPacket[]>(
      `SELECT DISTINCT b.id, b.booking_reference
       FROM bookings b
       JOIN inventory_calendar ic ON ic.booking_id = b.id
       WHERE b.status = 'PENDING_HOLD'
         AND ic.state = 'HELD'
         AND ic.expires_at IS NOT NULL
         AND ic.expires_at <= NOW()
       FOR UPDATE`
    );

    if (!dryRun && expiredHoldBookings.length > 0) {
      const bookingIds = expiredHoldBookings.map((r) => Number(r.id));
      const placeholders = bookingIds.map(() => '?').join(', ');

      const [calRes] = await conn.execute<ResultSetHeader>(
        `UPDATE inventory_calendar
         SET state = 'AVAILABLE', booking_id = NULL, hold_token = NULL, expires_at = NULL
         WHERE booking_id IN (${placeholders})
           AND state = 'HELD'`,
        bookingIds
      );
      expiredCalendarRows = calRes.affectedRows;

      const [bookRes] = await conn.execute<ResultSetHeader>(
        `UPDATE bookings
         SET status = 'CANCELLED'
         WHERE id IN (${placeholders})
           AND status = 'PENDING_HOLD'`,
        bookingIds
      );
      expiredBookings = bookRes.affectedRows;

      for (const row of expiredHoldBookings) {
        await conn.execute<ResultSetHeader>(
          `INSERT INTO outbox_events (event_type, aggregate_type, aggregate_id, payload_json)
           VALUES ('BOOKING_HOLD_EXPIRED', 'BOOKING', ?, CAST(? AS JSON))`,
          [
            String(row.id),
            JSON.stringify({ bookingReference: String(row.booking_reference) }),
          ]
        );
      }
    }

    await conn.commit();
  } catch (err) {
    try {
      await conn.rollback();
    } catch {
      // Ignore rollback error
    }
    throw err;
  } finally {
    conn.release();
  }

  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT
       b.id,
       b.booking_reference,
       b.status,
       COALESCE(bps.grand_total_minor, ROUND(b.total_amount_ngn * 100)) AS snapshot_total_minor,
       COALESCE(SUM(CASE WHEN f.entry_type IN ('ROOM_CHARGE', 'ADDON_CHARGE', 'TAX') THEN f.amount_minor ELSE 0 END), 0) AS charges_minor,
       COALESCE(SUM(CASE WHEN f.entry_type IN ('PAYMENT', 'REFUND') THEN f.amount_minor ELSE 0 END), 0) AS payments_minor,
       COALESCE(SUM(f.amount_minor), 0) AS net_folio_minor
     FROM bookings b
     LEFT JOIN booking_price_snapshots bps ON bps.booking_id = b.id
     LEFT JOIN folio_entries f ON f.booking_id = b.id
     WHERE b.status <> 'CANCELLED'
     GROUP BY b.id, b.booking_reference, b.status, bps.grand_total_minor, b.total_amount_ngn
     ORDER BY b.id DESC
     LIMIT ?`,
    [limit]
  );

  const drifts: ReconciliationDriftItem[] = [];
  for (const r of rows) {
    const bookingId = Number(r.id);
    const snapshotTotalMinor = Number(r.snapshot_total_minor) || 0;
    const chargesMinor = Number(r.charges_minor) || 0;
    const paymentsMinor = Number(r.payments_minor) || 0;
    const netFolioMinor = Number(r.net_folio_minor) || 0;
    const status = String(r.status);

    // Expected balance: settled bookings should have net folio near 0 (if room+tax+fees were posted)
    // or match snapshot minus payments. Flag only when folio has entries and diverges.
    const expectedBalanceMinor =
      status === 'CONFIRMED' || status === 'COMPLETED' ? 0 : snapshotTotalMinor;
    const driftMinor =
      netFolioMinor !== 0 ? netFolioMinor - expectedBalanceMinor : 0;

    if (driftMinor !== 0) {
      drifts.push({
        bookingId,
        bookingReference: String(r.booking_reference),
        status,
        snapshotTotalMinor,
        chargesMinor,
        paymentsMinor,
        netFolioMinor,
        expectedBalanceMinor,
        driftMinor,
      });
    }
  }

  return {
    expiredCalendarRows,
    expiredBookings,
    checkedBookings: rows.length,
    driftedBookings: drifts.length,
    drifts,
  };
}