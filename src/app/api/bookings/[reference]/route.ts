import { NextRequest, NextResponse } from 'next/server';
import { createMySqlConnection } from '@/lib/db';
import {
  BookingRecord,
  BookingStatus,
  GuestBillCharge,
  MenuPaymentMode,
  ServiceDepartment,
} from '@/types/booking';

const ALLOWED_STATUSES: BookingStatus[] = [
  'PENDING_PAYMENT',
  'CONFIRMED',
  'CANCELLED',
  'COMPLETED',
];

// Shared runtime booking map synced via helper
const bookingStore = new Map<string, BookingRecord>();

export function registerBookingInLookup(record: BookingRecord): void {
  bookingStore.set(record.bookingReference.toUpperCase(), record);
}

async function tryLoadChargesFromMySql(
  reference: string
): Promise<GuestBillCharge[] | null> {
  try {
    const conn = await createMySqlConnection();
    if (!conn) return null;
    try {
      const [rows] = await conn.execute(
        `SELECT request_id, department, items_summary, amount_ngn,
                payment_mode, payment_reference, created_at
         FROM guest_bill_charges
         WHERE booking_reference = ?
         ORDER BY created_at ASC`,
        [reference]
      );
      if (!Array.isArray(rows)) return null;
      return rows.map((row: Record<string, unknown>) => ({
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
    } finally {
      await conn.end();
    }
  } catch {
    return null;
  }
}

async function tryPersistChargeToMySql(
  reference: string,
  charge: GuestBillCharge
): Promise<boolean> {
  try {
    const conn = await createMySqlConnection();
    if (!conn) return false;
    try {
      await conn.execute(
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
      return true;
    } finally {
      await conn.end();
    }
  } catch {
    return false;
  }
}

async function tryLoadBookingFromMySql(
  reference: string
): Promise<BookingRecord | null> {
  try {
    const conn = await createMySqlConnection();
    if (!conn) return null;
    try {
      const [rows] = await conn.execute(
        `SELECT booking_reference, unit_id, unit_code, unit_name, location,
                guest_name, guest_email, guest_phone, check_in, check_out,
                nights, guests, gateway, payment_reference, total_amount_ngn,
                status, created_at
         FROM bookings
         WHERE booking_reference = ?
         LIMIT 1`,
        [reference]
      );
      if (!Array.isArray(rows) || rows.length === 0) return null;
      const row = rows[0] as Record<string, unknown>;
      const charges = (await tryLoadChargesFromMySql(reference)) ?? [];
      const serviceTotalNGN = charges.reduce(
        (sum, c) => sum + c.amountNGN,
        0
      );

      const cached = bookingStore.get(reference);
      const totalAmountNGN = Math.max(0, Number(row.total_amount_ngn) || 0);
      const nights = Math.max(1, Number(row.nights) || 1);

      const record: BookingRecord = {
        bookingReference: String(row.booking_reference),
        unit: cached?.unit ?? {
          id: String(row.unit_id ?? ''),
          propertyId: String(row.unit_id ?? ''),
          location: String(row.location ?? 'Abuja') as BookingRecord['unit']['location'],
          name: String(row.unit_name ?? ''),
          unitCode: String(row.unit_code ?? ''),
          category: 'Hotel Suite',
          city: String(row.location ?? 'Abuja'),
          country: 'Nigeria',
          maxGuests: 4,
          bedrooms: 1,
          bathrooms: 1,
          sizeSqm: 45,
          bedType: 'King',
          nightlyRateNGN: Math.round(totalAmountNGN / nights),
          cleaningFeeNGN: 0,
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
        },
        guest: {
          fullName: String(row.guest_name ?? ''),
          email: String(row.guest_email ?? ''),
          phone: String(row.guest_phone ?? ''),
          country: cached?.guest.country ?? 'Nigeria',
          specialRequests: cached?.guest.specialRequests,
        },
        quote: cached?.quote ?? {
          unitId: String(row.unit_id ?? ''),
          checkIn: String(row.check_in ?? ''),
          checkOut: String(row.check_out ?? ''),
          nights,
          guests: Math.max(1, Number(row.guests) || 1),
          nightlySubtotalNGN: totalAmountNGN,
          cleaningFeeNGN: 0,
          serviceFeeNGN: 0,
          taxNGN: 0,
          totalAmountNGN,
        },
        gateway: (row.gateway
          ? String(row.gateway)
          : 'Paystack') as BookingRecord['gateway'],
        paymentReference: String(row.payment_reference ?? ''),
        status: (row.status
          ? String(row.status)
          : 'CONFIRMED') as BookingStatus,
        serviceCharges: charges,
        serviceTotalNGN,
        createdAt:
          row.created_at instanceof Date
            ? row.created_at.toISOString()
            : String(row.created_at),
      };

      bookingStore.set(reference, record);
      return record;
    } finally {
      await conn.end();
    }
  } catch {
    return null;
  }
}

async function tryUpdateBookingStatusInMySql(
  reference: string,
  status: BookingStatus
): Promise<boolean> {
  try {
    const conn = await createMySqlConnection();
    if (!conn) return false;
    try {
      await conn.execute(
        `UPDATE bookings SET status = ? WHERE booking_reference = ?`,
        [status, reference]
      );
      return true;
    } finally {
      await conn.end();
    }
  } catch {
    return false;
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
    bookingStore.get(cleanRef) ?? (await tryLoadBookingFromMySql(cleanRef));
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
      action?: 'CANCEL' | 'COMPLETE' | 'CONFIRM';
      status?: BookingStatus;
    };

    if (!cleanRef) {
      return NextResponse.json(
        { error: 'Booking reference is required.' },
        { status: 400 }
      );
    }

    const existing =
      bookingStore.get(cleanRef) ?? (await tryLoadBookingFromMySql(cleanRef));
    let nextStatus: BookingStatus | null = null;

    if (body.action === 'CANCEL') nextStatus = 'CANCELLED';
    else if (body.action === 'COMPLETE') nextStatus = 'COMPLETED';
    else if (body.action === 'CONFIRM') nextStatus = 'CONFIRMED';
    else if (body.status && ALLOWED_STATUSES.includes(body.status)) {
      nextStatus = body.status;
    }

    if (!nextStatus) {
      return NextResponse.json(
        {
          error:
            'Provide a valid action (CANCEL, COMPLETE, CONFIRM) or status.',
        },
        { status: 400 }
      );
    }

    const persistedToDatabase = await tryUpdateBookingStatusInMySql(
      cleanRef,
      nextStatus
    );

    if (!existing) {
      return NextResponse.json(
        {
          updated: true,
          persistedToDatabase,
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
        persistedToDatabase,
        booking: updatedRecord,
      },
      { status: 200 }
    );
  } catch {
    return NextResponse.json(
      { error: 'Invalid booking status update payload.' },
      { status: 400 }
    );
  }
}