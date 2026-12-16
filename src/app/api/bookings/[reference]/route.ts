import { NextRequest, NextResponse } from 'next/server';
import { BookingRecord, BookingStatus } from '@/types/booking';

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

  const record = bookingStore.get(cleanRef);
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

    const existing = bookingStore.get(cleanRef);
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

    if (!existing) {
      // Allow cancellation/status update even for client-held session bookings
      return NextResponse.json(
        {
          updated: true,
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