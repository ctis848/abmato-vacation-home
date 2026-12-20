import type { RowDataPacket } from 'mysql2/promise';
import mysql from 'mysql2/promise';
import { NextRequest, NextResponse } from 'next/server';

interface LedgerBookingRow extends RowDataPacket {
  id: number;
  booking_reference: string;
  unit_id: string;
  status: string;
  display_currency: string | null;
  snapshot_total_minor: number | string;
  charges_minor: number | string;
  payments_minor: number | string;
  refunds_minor: number | string;
  net_folio_minor: number | string;
  gateway_paid_ngn: number | string;
}

interface OutboxStatsRow extends RowDataPacket {
  pending_count: number | string;
  processing_count: number | string;
  failed_count: number | string;
  sent_count: number | string;
}

interface HoldStatsRow extends RowDataPacket {
  active_holds: number | string;
  expired_holds: number | string;
  booked_nights: number | string;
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

export async function GET(request: NextRequest) {
  const pool = getDbPool();
  if (!pool) {
    return NextResponse.json(
      { error: 'Database is not configured.' },
      { status: 503 }
    );
  }

  const { searchParams } = new URL(request.url);
  const statusFilter = searchParams.get('status')?.trim().toUpperCase() || '';
  const limit = Math.min(Math.max(Number(searchParams.get('limit') || 50), 1), 200);

  try {
    const params: Array<string | number> = [];
    const whereClause = statusFilter ? 'WHERE b.status = ?' : '';
    if (statusFilter) params.push(statusFilter);
    params.push(limit);

    const [rows] = await pool.query<LedgerBookingRow[]>(
      `SELECT
         b.id,
         b.booking_reference,
         b.unit_id,
         b.status,
         b.display_currency,
         COALESCE(bps.grand_total_minor, ROUND(b.total_amount_ngn * 100)) AS snapshot_total_minor,
         COALESCE(SUM(CASE WHEN f.entry_type IN ('ROOM_CHARGE', 'ADDON_CHARGE', 'TAX') THEN f.amount_minor ELSE 0 END), 0) AS charges_minor,
         COALESCE(SUM(CASE WHEN f.entry_type = 'PAYMENT' THEN f.amount_minor ELSE 0 END), 0) AS payments_minor,
         COALESCE(SUM(CASE WHEN f.entry_type = 'REFUND' THEN f.amount_minor ELSE 0 END), 0) AS refunds_minor,
         COALESCE(SUM(f.amount_minor), 0) AS net_folio_minor,
         COALESCE((
           SELECT SUM(pt.amount_ngn)
           FROM payment_transactions pt
           WHERE pt.booking_id = b.id AND pt.gateway_status = 'SUCCESS'
         ), 0) AS gateway_paid_ngn
       FROM bookings b
       LEFT JOIN booking_price_snapshots bps ON bps.booking_id = b.id
       LEFT JOIN folio_entries f ON f.booking_id = b.id
       ${whereClause}
       GROUP BY b.id, b.booking_reference, b.unit_id, b.status, b.display_currency,
                bps.grand_total_minor, b.total_amount_ngn
       ORDER BY b.id DESC
       LIMIT ?`,
      params
    );

    const [outboxRows] = await pool.query<OutboxStatsRow[]>(
      `SELECT
         COALESCE(SUM(CASE WHEN status = 'PENDING' THEN 1 ELSE 0 END), 0) AS pending_count,
         COALESCE(SUM(CASE WHEN status = 'PROCESSING' THEN 1 ELSE 0 END), 0) AS processing_count,
         COALESCE(SUM(CASE WHEN status = 'FAILED' THEN 1 ELSE 0 END), 0) AS failed_count,
         COALESCE(SUM(CASE WHEN status = 'SENT' THEN 1 ELSE 0 END), 0) AS sent_count
       FROM outbox_events`
    );

    const [holdRows] = await pool.query<HoldStatsRow[]>(
      `SELECT
         COALESCE(SUM(CASE WHEN state = 'HELD' AND (expires_at IS NULL OR expires_at > NOW()) THEN 1 ELSE 0 END), 0) AS active_holds,
         COALESCE(SUM(CASE WHEN state = 'HELD' AND expires_at IS NOT NULL AND expires_at <= NOW() THEN 1 ELSE 0 END), 0) AS expired_holds,
         COALESCE(SUM(CASE WHEN state = 'BOOKED' THEN 1 ELSE 0 END), 0) AS booked_nights
       FROM inventory_calendar`
    );

    let snapshotTotalMinor = 0;
    let chargesMinor = 0;
    let paymentsMinor = 0;
    let refundsMinor = 0;
    let netFolioMinor = 0;
    let gatewayPaidNGN = 0;
    let driftedCount = 0;

    const bookings = rows.map((r) => {
      const snap = Number(r.snapshot_total_minor) || 0;
      const charges = Number(r.charges_minor) || 0;
      const payments = Number(r.payments_minor) || 0;
      const refunds = Number(r.refunds_minor) || 0;
      const net = Number(r.net_folio_minor) || 0;
      const paidNgn = Number(r.gateway_paid_ngn) || 0;
      const status = String(r.status);

      const expectedBalance =
        status === 'CONFIRMED' || status === 'COMPLETED' ? 0 : snap;
      const driftMinor = net !== 0 ? net - expectedBalance : 0;
      if (status !== 'CANCELLED' && driftMinor !== 0) {
        driftedCount += 1;
      }

      snapshotTotalMinor += snap;
      chargesMinor += charges;
      paymentsMinor += payments;
      refundsMinor += refunds;
      netFolioMinor += net;
      gatewayPaidNGN += paidNgn;

      return {
        bookingId: Number(r.id),
        bookingReference: String(r.booking_reference),
        unitId: String(r.unit_id),
        status,
        displayCurrency: r.display_currency || 'NGN',
        snapshotTotalMinor: snap,
        chargesMinor: charges,
        paymentsMinor: payments,
        refundsMinor: refunds,
        netFolioMinor: net,
        gatewayPaidNGN: paidNgn,
        driftMinor,
      };
    });

    const outbox = outboxRows[0] ?? {
      pending_count: 0,
      processing_count: 0,
      failed_count: 0,
      sent_count: 0,
    };
    const holds = holdRows[0] ?? {
      active_holds: 0,
      expired_holds: 0,
      booked_nights: 0,
    };

    return NextResponse.json(
      {
        generatedAt: new Date().toISOString(),
        totals: {
          bookingCount: bookings.length,
          driftedCount,
          snapshotTotalMinor,
          chargesMinor,
          paymentsMinor,
          refundsMinor,
          netFolioMinor,
          gatewayPaidNGN,
        },
        outbox: {
          pending: Number(outbox.pending_count) || 0,
          processing: Number(outbox.processing_count) || 0,
          failed: Number(outbox.failed_count) || 0,
          sent: Number(outbox.sent_count) || 0,
        },
        inventory: {
          activeHolds: Number(holds.active_holds) || 0,
          expiredHolds: Number(holds.expired_holds) || 0,
          bookedNights: Number(holds.booked_nights) || 0,
        },
        bookings,
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('[api/pms/ledger-summary] failed:', err);
    return NextResponse.json(
      { error: 'Failed to load PMS ledger summary.' },
      { status: 500 }
    );
  }
}