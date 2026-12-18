import { NextRequest, NextResponse } from 'next/server';

export type PaymentLogSource =
  | 'INITIAL_BOOKING'
  | 'WALK_IN'
  | 'VERIFY_CALLBACK'
  | 'WEBHOOK';

export type PaymentLogStatus = 'SUCCESS' | 'FAILED' | 'PENDING';

export interface PaymentLogEntry {
  id: string;
  paymentReference: string;
  bookingReference?: string | null;
  source: PaymentLogSource;
  gateway: 'Flutterwave';
  channel?: string | null;
  amountNGN: number;
  currency: string;
  status: PaymentLogStatus;
  guestName?: string | null;
  guestEmail?: string | null;
  location?: string | null;
  recordedAt: string;
}

const MAX_LOGS = 500;
const paymentLogs: PaymentLogEntry[] = [];

export function recordPaymentLog(entry: PaymentLogEntry): PaymentLogEntry {
  const existingIndex = paymentLogs.findIndex(
    (item) =>
      item.paymentReference.toLowerCase() ===
        entry.paymentReference.toLowerCase() &&
      item.source === entry.source &&
      item.status === entry.status
  );

  if (existingIndex >= 0) {
    paymentLogs[existingIndex] = entry;
  } else {
    paymentLogs.unshift(entry);
    if (paymentLogs.length > MAX_LOGS) {
      paymentLogs.length = MAX_LOGS;
    }
  }

  return entry;
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const reference = searchParams.get('reference')?.trim().toLowerCase() ?? '';
  const email = searchParams.get('email')?.trim().toLowerCase() ?? '';
  const location = searchParams.get('location')?.trim().toLowerCase() ?? '';
  const source = searchParams.get('source')?.trim().toUpperCase() ?? '';

  const logs = paymentLogs.filter((item) => {
    if (reference) {
      const refMatch = item.paymentReference.toLowerCase().includes(reference);
      const bookingMatch = (item.bookingReference ?? '')
        .toLowerCase()
        .includes(reference);
      if (!refMatch && !bookingMatch) return false;
    }
    if (email && (item.guestEmail ?? '').toLowerCase() !== email) {
      return false;
    }
    if (
      location &&
      location !== 'all' &&
      (item.location ?? '').toLowerCase() !== location
    ) {
      return false;
    }
    if (source && source !== 'ALL' && item.source !== source) {
      return false;
    }
    return true;
  });

  return NextResponse.json(
    { count: logs.length, logs },
    { status: 200, headers: { 'Cache-Control': 'no-store' } }
  );
}