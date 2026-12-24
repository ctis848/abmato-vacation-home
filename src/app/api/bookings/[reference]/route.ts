import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import mysql from 'mysql2/promise';
import { NextRequest, NextResponse } from 'next/server';
import { ABMATO_PROPERTIES } from '@/data/properties';
import { createMySqlConnection } from '@/lib/db';
import {
  BookingRecord,
  BookingStatus,
  GuestBillCharge,
  MenuPaymentMode,
  PaymentGateway,
  ServiceDepartment,
} from '@/types/booking';

interface ChargeRow extends RowDataPacket {
  request_id: string;
  department: string;
  items_summary: string;
  amount_ngn: number | string;
  payment_mode: string | null;
  payment_reference: string | null;
  created_at: Date | string;
}

interface BookingRow extends RowDataPacket {
  id: number;
  booking_reference: string;
  unit_id: string;
  guest_full_name: string | null;
  guest_email: string | null;
  guest_phone: string | null;
  guest_country: string | null;
  special_requests: string | null;
  check_in: Date | string | null;
  check_out: Date | string | null;
  nights: number | string | null;
  guests: number | string | null;
  nightly_subtotal_ngn: number | string | null;
  cleaning_fee_ngn: number | string | null;
  service_fee_ngn: number | string | null;
  tax_ngn: number | string | null;
  total_amount_ngn: number | string | null;
  display_currency: string | null;
  status: string | null;
  created_at: Date | string;
  gateway: string | null;
  payment_reference: string | null;
  grand_total_minor: number | string | null;
}

const ALLOWED_STATUSES: BookingStatus[] = [
  'PENDING_PAYMENT',
  'CONFIRMED',
  'CHECKED_IN',
  'CANCELLED',
  'COMPLETED',
];

const bookingStore = new Map<string, BookingRecord>();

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

function normalizeStatus(raw: string | null | undefined): BookingStatus {
  if (raw === 'PENDING_HOLD' || raw === 'PENDING_PAYMENT') {
    return 'PENDING_PAYMENT';
  }
  if (
    raw === 'CONFIRMED' ||
    raw === 'CHECKED_IN' ||
    raw === 'CANCELLED' ||
    raw === 'COMPLETED'
  ) {
    return raw;
  }
  return 'CONFIRMED';
}

export function registerBookingInLookup(record: BookingRecord): void {
  bookingStore.set(record.bookingReference.toUpperCase(), record);
}

async function loadChargesFromExecutor(
  exec: { query: mysql.Pool['query'] },
  reference: string
): Promise<GuestBillCharge[]> {
  try {
    const [rows] = await exec.query<ChargeRow[]>(
      `SELECT request_id, department, items_summary, amount_ngn,
              payment_mode, payment_reference, created_at
       FROM guest_bill_charges
       WHERE booking_reference = ?
       ORDER BY created_at ASC`,
      [reference]
    );
    if (!Array.isArray(rows)) return [];
    return rows.map((row) => ({
      requestId: String(row.request_id),
      department: String(row.department) as ServiceDepartment,
      itemsSummary: String(row.items_summary),
      amountNGN: Math.max(0, Number(row.amount_ngn) || 0),
      paymentMode: (row.payment_mode
        ? String(row.payment_mode)
        : 'BILL_TO_ROOM') as MenuPaymentMode,
      paymentReference: row.payment_reference
        ? String(row.payment_reference)
        : undefined,
      createdAt:
        row.created_at instanceof Date
          ? row.created_at.toISOString()
          : String(row.created_at),
    }));
  } catch (err) {
    console.error('[bookings/[reference]] loadChargesFromExecutor failed:', err);
    return [];
  }
}

async function tryPersistChargeToMySql(
  reference: string,
  charge: GuestBillCharge
): Promise<boolean> {
  const pool = getDbPool();
  const runWith = async (exec: {
    query: mysql.Pool['query'];
    execute: mysql.Pool['execute'];
  }) => {
    await exec.execute(
      `INSERT INTO guest_bill_charges (
        booking_reference, request_id, department, items_summary,
        amount_ngn, payment_mode, payment_reference
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        department = VALUES(department),
        items_summary = VALUES(items_summary),
        amount_ngn = VALUES(amount_ngn),
        payment_mode = VALUES(payment_mode),
        payment_reference = VALUES(payment_reference)`,
      [
        reference,
        charge.requestId,
        charge.department,
        charge.itemsSummary,
        charge.amountNGN,
        charge.paymentMode,
        charge.paymentReference ?? null,
      ]
    );

    const [bookingRows] = await exec.query<RowDataPacket[]>(
      `SELECT id FROM bookings WHERE booking_reference = ? LIMIT 1`,
      [reference]
    );
    if (bookingRows.length > 0) {
      const bookingId = Number(bookingRows[0].id);
      const amountMinor = Math.round(Math.max(0, charge.amountNGN) * 100);
      const [existingFolio] = await exec.query<RowDataPacket[]>(
        `SELECT id FROM folio_entries
         WHERE booking_id = ? AND entry_type = 'ADDON_CHARGE' AND provider_ref = ?
         LIMIT 1`,
        [bookingId, charge.requestId]
      );
      if (existingFolio.length === 0) {
        await exec.execute(
          `INSERT INTO folio_entries (
             booking_id, entry_type, description, amount_minor,
             currency, provider, provider_ref, created_by
           ) VALUES (?, 'ADDON_CHARGE', ?, ?, 'NGN', ?, ?, 'SERVICE_DESK')`,
          [
            bookingId,
            `${charge.department}: ${charge.itemsSummary}`.slice(0, 255),
            amountMinor,
            charge.paymentMode,
            charge.requestId,
          ]
        );
      }
    }
  };

  try {
    if (pool) {
      await runWith(pool);
      return true;
    }
    const conn = await createMySqlConnection();
    if (!conn) return false;
    try {
      await runWith(conn);
      return true;
    } finally {
      await conn.end();
    }
  } catch (err) {
    console.error('[bookings/[reference]] tryPersistChargeToMySql failed:', err);
    return false;
  }
}

async function tryLoadBookingFromMySql(
  reference: string
): Promise<BookingRecord | null> {
  const querySql = `SELECT
      b.id, b.booking_reference, b.unit_id,
      b.guest_full_name, b.guest_email, b.guest_phone, b.guest_country,
      b.special_requests, b.check_in, b.check_out, b.nights, b.guests,
      b.nightly_subtotal_ngn, b.cleaning_fee_ngn, b.service_fee_ngn,
      b.tax_ngn, b.total_amount_ngn, b.display_currency, b.status, b.created_at,
      pt.gateway, pt.payment_reference,
      bps.grand_total_minor
    FROM bookings b
    LEFT JOIN payment_transactions pt ON pt.booking_id = b.id
    LEFT JOIN booking_price_snapshots bps ON bps.booking_id = b.id
    WHERE b.booking_reference = ?
    ORDER BY pt.id DESC
    LIMIT 1`;

  const buildRecord = async (
    exec: { query: mysql.Pool['query'] },
    row: BookingRow
  ): Promise<BookingRecord> => {
    const charges = await loadChargesFromExecutor(exec, reference);
    const serviceTotalNGN = charges.reduce((sum, c) => sum + c.amountNGN, 0);
    const cached = bookingStore.get(reference);

    const catalogUnit = ABMATO_PROPERTIES.find(
      (item) => item.id === String(row.unit_id ?? '')
    );
    const nights = Math.max(1, Number(row.nights) || 1);
    const snapshotAmountNGN =
      row.grand_total_minor !== null && row.grand_total_minor !== undefined
        ? Number(row.grand_total_minor) / 100
        : null;
    const totalAmountNGN = Math.max(
      0,
      snapshotAmountNGN ?? (Number(row.total_amount_ngn) || 0)
    );
    const nightlySubtotalNGN = Math.max(
      0,
      Number(row.nightly_subtotal_ngn) || totalAmountNGN
    );

    const unit = catalogUnit ??
      cached?.unit ?? {
        id: String(row.unit_id ?? ''),
        propertyId: String(row.unit_id ?? ''),
        location: 'Abuja' as BookingRecord['unit']['location'],
        name: String(row.unit_id ?? ''),
        unitCode: String(row.unit_id ?? ''),
        category: 'Hotel Suite',
        city: 'Abuja',
        country: 'Nigeria',
        maxGuests: 4,
        bedrooms: 1,
        bathrooms: 1,
        sizeSqm: 45,
        bedType: 'King',
        nightlyRateNGN: Math.round(nightlySubtotalNGN / nights),
        cleaningFeeNGN: Number(row.cleaning_fee_ngn) || 0,
        serviceFeeRate: 0,
        rating: 4.9,
        reviewCount: 0,
        isInstantBook: true,
        heroImage: '/img/room/room-1.jpg',
        gallery: [],
        highlights: [],
        amenities: [],
        description: '',
        blockedDateRanges: [],
      };

    const record: BookingRecord = {
      bookingReference: String(row.booking_reference),
      unit,
      guest: {
        fullName: String(row.guest_full_name ?? cached?.guest.fullName ?? ''),
        email: String(row.guest_email ?? cached?.guest.email ?? ''),
        phone: String(row.guest_phone ?? cached?.guest.phone ?? ''),
        country: String(row.guest_country ?? cached?.guest.country ?? 'Nigeria'),
        specialRequests:
          row.special_requests ?? cached?.guest.specialRequests ?? undefined,
      },
      quote: {
        unitId: unit.id,
        checkIn: row.check_in
          ? String(row.check_in).slice(0, 10)
          : cached?.quote.checkIn ?? '',
        checkOut: row.check_out
          ? String(row.check_out).slice(0, 10)
          : cached?.quote.checkOut ?? '',
        nights,
        guests: Math.max(1, Number(row.guests) || 1),
        nightlySubtotalNGN,
        cleaningFeeNGN: Math.max(0, Number(row.cleaning_fee_ngn) || 0),
        serviceFeeNGN: Math.max(0, Number(row.service_fee_ngn) || 0),
        taxNGN: Math.max(0, Number(row.tax_ngn) || 0),
        totalAmountNGN,
      },
      gateway: (row.gateway
        ? String(row.gateway)
        : 'Flutterwave') as PaymentGateway,
      paymentReference: String(
        row.payment_reference ?? `FLW-${row.booking_reference}`
      ),
      status: normalizeStatus(row.status),
      serviceCharges: charges,
      serviceTotalNGN,
      createdAt:
        row.created_at instanceof Date
          ? row.created_at.toISOString()
          : String(row.created_at),
    };

    bookingStore.set(reference, record);
    return record;
  };

  try {
    const pool = getDbPool();
    if (pool) {
      const [rows] = await pool.query<BookingRow[]>(querySql, [reference]);
      if (!Array.isArray(rows) || rows.length === 0) return null;
      return buildRecord(pool, rows[0]);
    }

    const conn = await createMySqlConnection();
    if (!conn) return null;
    try {
      const [rows] = await conn.execute<BookingRow[]>(querySql, [reference]);
      if (!Array.isArray(rows) || rows.length === 0) return null;
      return buildRecord(conn, rows[0]);
    } finally {
      await conn.end();
    }
  } catch (err) {
    console.error('[bookings/[reference]] tryLoadBookingFromMySql failed:', err);
    return null;
  }
}

interface TransitionResult {
  updated: boolean;
  found: boolean;
  alreadyCheckedIn: boolean;
  conflictError?: string;
  status: BookingStatus;
}

async function updateBookingStatusTransactionalInMySql(
  reference: string,
  nextStatus: BookingStatus
): Promise<TransitionResult> {
  const pool = getDbPool();
  if (!pool) {
    const conn = await createMySqlConnection();
    if (!conn) {
      return {
        updated: false,
        found: false,
        alreadyCheckedIn: false,
        status: nextStatus,
      };
    }
    try {
      const [rows] = await conn.execute<RowDataPacket[]>(
        `SELECT status FROM bookings WHERE booking_reference = ? LIMIT 1`,
        [reference]
      );
      if (!Array.isArray(rows) || rows.length === 0) {
        return {
          updated: false,
          found: false,
          alreadyCheckedIn: false,
          status: nextStatus,
        };
      }
      const currentStatus = normalizeStatus(String(rows[0].status ?? ''));
      if (nextStatus === 'CHECKED_IN') {
        if (currentStatus === 'CHECKED_IN') {
          return {
            updated: false,
            found: true,
            alreadyCheckedIn: true,
            status: 'CHECKED_IN',
          };
        }
        if (currentStatus === 'CANCELLED' || currentStatus === 'COMPLETED') {
          return {
            updated: false,
            found: true,
            alreadyCheckedIn: false,
            conflictError: `Cannot check in a ${currentStatus} booking.`,
            status: currentStatus,
          };
        }
      }
      await conn.execute<ResultSetHeader>(
        `UPDATE bookings SET status = ? WHERE booking_reference = ?`,
        [nextStatus, reference]
      );
      return {
        updated: true,
        found: true,
        alreadyCheckedIn: false,
        status: nextStatus,
      };
    } finally {
      await conn.end();
    }
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [rows] = await conn.query<RowDataPacket[]>(
      `SELECT id, status FROM bookings WHERE booking_reference = ? LIMIT 1 FOR UPDATE`,
      [reference]
    );
    if (!Array.isArray(rows) || rows.length === 0) {
      await conn.rollback();
      return {
        updated: false,
        found: false,
        alreadyCheckedIn: false,
        status: nextStatus,
      };
    }

    const bookingId = Number(rows[0].id);
    const currentStatus = normalizeStatus(String(rows[0].status ?? ''));

    if (nextStatus === 'CHECKED_IN') {
      if (currentStatus === 'CHECKED_IN') {
        await conn.commit();
        return {
          updated: false,
          found: true,
          alreadyCheckedIn: true,
          status: 'CHECKED_IN',
        };
      }
      if (currentStatus === 'CANCELLED' || currentStatus === 'COMPLETED') {
        await conn.rollback();
        return {
          updated: false,
          found: true,
          alreadyCheckedIn: false,
          conflictError: `Cannot check in a ${currentStatus} booking.`,
          status: currentStatus,
        };
      }
    }

    await conn.execute<ResultSetHeader>(
      `UPDATE bookings SET status = ? WHERE id = ?`,
      [nextStatus, bookingId]
    );

    if (nextStatus === 'CHECKED_IN') {
      await conn.execute<ResultSetHeader>(
        `UPDATE inventory_calendar
         SET state = 'BOOKED', expires_at = NULL
         WHERE booking_id = ?`,
        [bookingId]
      );
      await conn.execute<ResultSetHeader>(
        `INSERT INTO outbox_events (event_type, aggregate_type, aggregate_id, payload_json)
         VALUES ('BOOKING_CHECKED_IN', 'BOOKING', ?, CAST(? AS JSON))`,
        [String(bookingId), JSON.stringify({ bookingReference: reference })]
      );
    } else if (nextStatus === 'CANCELLED') {
      await conn.execute<ResultSetHeader>(
        `UPDATE inventory_calendar
         SET state = 'AVAILABLE', booking_id = NULL, hold_token = NULL, expires_at = NULL
         WHERE booking_id = ?`,
        [bookingId]
      );
      await conn.execute<ResultSetHeader>(
        `INSERT INTO outbox_events (event_type, aggregate_type, aggregate_id, payload_json)
         VALUES ('BOOKING_CANCELLED', 'BOOKING', ?, CAST(? AS JSON))`,
        [String(bookingId), JSON.stringify({ bookingReference: reference })]
      );
    } else if (nextStatus === 'CONFIRMED') {
      await conn.execute<ResultSetHeader>(
        `UPDATE inventory_calendar
         SET state = 'BOOKED', expires_at = NULL
         WHERE booking_id = ? AND state = 'HELD'`,
        [bookingId]
      );
      await conn.execute<ResultSetHeader>(
        `INSERT INTO outbox_events (event_type, aggregate_type, aggregate_id, payload_json)
         VALUES ('BOOKING_CONFIRMED', 'BOOKING', ?, CAST(? AS JSON))`,
        [String(bookingId), JSON.stringify({ bookingReference: reference })]
      );
    } else if (nextStatus === 'COMPLETED') {
      await conn.execute<ResultSetHeader>(
        `INSERT INTO outbox_events (event_type, aggregate_type, aggregate_id, payload_json)
         VALUES ('BOOKING_COMPLETED', 'BOOKING', ?, CAST(? AS JSON))`,
        [String(bookingId), JSON.stringify({ bookingReference: reference })]
      );
    }

    await conn.commit();
    return {
      updated: true,
      found: true,
      alreadyCheckedIn: false,
      status: nextStatus,
    };
  } catch (err) {
    try {
      await conn.rollback();
    } catch {
      // Ignore rollback error
    }
    console.error(
      '[bookings/[reference]] updateBookingStatusTransactionalInMySql failed:',
      err
    );
    return {
      updated: false,
      found: false,
      alreadyCheckedIn: false,
      status: nextStatus,
    };
  } finally {
    conn.release();
  }
}

export async function addServiceChargeToBooking(
  reference: string,
  charge: GuestBillCharge
): Promise<BookingRecord | null> {
  const cleanRef = reference.trim().toUpperCase();
  if (!cleanRef) return null;

  await tryPersistChargeToMySql(cleanRef, charge);

  const existing =
    (await tryLoadBookingFromMySql(cleanRef)) ?? bookingStore.get(cleanRef);
  if (!existing) return null;

  const deduped = (existing.serviceCharges ?? []).filter(
    (c) => c.requestId !== charge.requestId
  );
  const nextCharges = [...deduped, charge];
  const nextServiceTotalNGN = nextCharges.reduce(
    (sum, item) => sum + item.amountNGN,
    0
  );

  const updated: BookingRecord = {
    ...existing,
    serviceCharges: nextCharges,
    serviceTotalNGN: nextServiceTotalNGN,
  };
  bookingStore.set(cleanRef, updated);
  return updated;
}

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ reference: string }> }
) {
  const { reference } = await context.params;
  const cleanRef = reference?.trim().toUpperCase();

  if (!cleanRef) {
    return NextResponse.json(
      { error: 'Booking reference is required.' },
      { status: 400 }
    );
  }

  const record =
    (await tryLoadBookingFromMySql(cleanRef)) ?? bookingStore.get(cleanRef);
  if (!record) {
    return NextResponse.json(
      {
        found: false,
        reference: cleanRef,
        message: `No booking found for reference ${cleanRef}.`,
      },
      { status: 404 }
    );
  }

  return NextResponse.json({ found: true, booking: record }, { status: 200 });
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ reference: string }> }
) {
  try {
    const { reference } = await context.params;
    const cleanRef = reference?.trim().toUpperCase();
    const body = (await request.json()) as {
      action?: 'CANCEL' | 'COMPLETE' | 'CONFIRM' | 'CHECK_IN';
      status?: BookingStatus;
    };

    if (!cleanRef) {
      return NextResponse.json(
        { error: 'Booking reference is required.' },
        { status: 400 }
      );
    }

    const existing =
      (await tryLoadBookingFromMySql(cleanRef)) ?? bookingStore.get(cleanRef);

    let nextStatus: BookingStatus | null = null;
    if (body.action === 'CANCEL') nextStatus = 'CANCELLED';
    else if (body.action === 'COMPLETE') nextStatus = 'COMPLETED';
    else if (body.action === 'CONFIRM') nextStatus = 'CONFIRMED';
    else if (body.action === 'CHECK_IN') nextStatus = 'CHECKED_IN';
    else if (body.status && ALLOWED_STATUSES.includes(body.status)) {
      nextStatus = body.status;
    }

    if (!nextStatus) {
      return NextResponse.json(
        {
          error:
            'Provide a valid action (CANCEL, COMPLETE, CONFIRM, CHECK_IN) or status.',
        },
        { status: 400 }
      );
    }

    if (existing && nextStatus === 'CHECKED_IN') {
      if (existing.status === 'CHECKED_IN') {
        return NextResponse.json(
          {
            message: `Booking ${cleanRef} is already checked in.`,
            alreadyCheckedIn: true,
            persistedToDatabase: true,
            booking: existing,
          },
          { status: 200 }
        );
      }
      if (existing.status === 'CANCELLED' || existing.status === 'COMPLETED') {
        return NextResponse.json(
          {
            error: `Cannot check in a ${existing.status} booking.`,
            booking: existing,
          },
          { status: 409 }
        );
      }
    }

    const dbResult = await updateBookingStatusTransactionalInMySql(
      cleanRef,
      nextStatus
    );

    if (dbResult.conflictError) {
      return NextResponse.json(
        { error: dbResult.conflictError, status: dbResult.status },
        { status: 409 }
      );
    }

    if (!existing && !dbResult.found) {
      return NextResponse.json(
        {
          updated: false,
          persistedToDatabase: false,
          reference: cleanRef,
          error: `Booking ${cleanRef} was not found or could not be updated.`,
        },
        { status: 404 }
      );
    }

    if (dbResult.alreadyCheckedIn) {
      const currentRecord = existing
        ? { ...existing, status: 'CHECKED_IN' as BookingStatus }
        : undefined;
      if (currentRecord) bookingStore.set(cleanRef, currentRecord);
      return NextResponse.json(
        {
          message: `Booking ${cleanRef} is already checked in.`,
          alreadyCheckedIn: true,
          persistedToDatabase: true,
          status: 'CHECKED_IN',
          booking: currentRecord,
        },
        { status: 200 }
      );
    }

    if (!existing) {
      return NextResponse.json(
        {
          updated: true,
          persistedToDatabase: dbResult.updated,
          reference: cleanRef,
          status: nextStatus,
          updatedAt: new Date().toISOString(),
        },
        { status: 200 }
      );
    }

    const updatedRecord: BookingRecord = {
      ...existing,
      status: nextStatus,
    };
    bookingStore.set(cleanRef, updatedRecord);

    return NextResponse.json(
      {
        message: `Booking ${cleanRef} updated to ${nextStatus}.`,
        alreadyCheckedIn: false,
        persistedToDatabase: dbResult.updated,
        booking: updatedRecord,
      },
      { status: 200 }
    );
  } catch (err) {
    console.error('[bookings/[reference]] PATCH failed:', err);
    return NextResponse.json(
      { error: 'Invalid booking status update payload.' },
      { status: 400 }
    );
  }
}