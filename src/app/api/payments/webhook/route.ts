import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { recordPaymentLog } from '@/app/api/payments/log/route';
import { settleFlutterwavePaymentInMySql } from '@/lib/pms/settleFlutterwavePayment';

interface FlutterwaveWebhookPayload {
  event?: string;
  data?: {
    id?: number | string;
    tx_ref?: string;
    status?: string;
    currency?: string;
    amount?: number;
    payment_type?: string;
    customer?: {
      email?: string;
      name?: string;
    };
    meta?: {
      bookingReference?: string | null;
      location?: string | null;
    };
  };
}

function isValidWebhookHash(request: NextRequest): boolean {
  const expected = process.env.FLUTTERWAVE_WEBHOOK_HASH?.trim();
  const received = request.headers.get('verif-hash')?.trim();
  if (!expected || !received) return false;

  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(received, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function POST(request: NextRequest) {
  if (!isValidWebhookHash(request)) {
    return NextResponse.json(
      { error: 'Invalid webhook signature.' },
      { status: 401 }
    );
  }

  let payload: FlutterwaveWebhookPayload;
  try {
    payload = (await request.json()) as FlutterwaveWebhookPayload;
  } catch {
    return NextResponse.json(
      { error: 'Invalid webhook JSON payload.' },
      { status: 400 }
    );
  }

  const tx = payload.data;
  const txRef = tx?.tx_ref?.trim();
  if (!txRef) {
    return NextResponse.json(
      { received: true, ignored: 'missing_tx_ref' },
      { status: 200 }
    );
  }

  const isSuccess =
    payload.event === 'charge.completed' && tx?.status === 'successful';
  const gatewayStatus = isSuccess ? 'SUCCESS' : 'FAILED';
  const amountNGN = Math.round(Number(tx?.amount) || 0);
  const bookingReference = tx?.meta?.bookingReference ?? null;
  const transactionId =
    tx?.id !== undefined && tx?.id !== null ? String(tx.id) : null;

  const settlement = await settleFlutterwavePaymentInMySql({
    paymentReference: txRef,
    transactionId,
    bookingReference,
    amountNGN,
    currency: (tx?.currency || 'NGN').toUpperCase(),
    channel: tx?.payment_type ?? null,
    gatewayStatus,
    source: 'WEBHOOK',
    guestName: tx?.customer?.name ?? null,
    guestEmail: tx?.customer?.email ?? null,
    location: tx?.meta?.location ?? null,
  });

  recordPaymentLog({
    id: `PAYLOG-WH-${transactionId || txRef}-${gatewayStatus}`,
    paymentReference: txRef,
    bookingReference: settlement.bookingReference ?? bookingReference,
    source: 'WEBHOOK',
    gateway: 'Flutterwave',
    channel: tx?.payment_type ?? null,
    amountNGN,
    currency: (tx?.currency || 'NGN').toUpperCase(),
    status: gatewayStatus,
    guestName: tx?.customer?.name ?? null,
    guestEmail: tx?.customer?.email ?? null,
    location: tx?.meta?.location ?? null,
    recordedAt: new Date().toISOString(),
  });

  return NextResponse.json(
    {
      received: true,
      gatewayStatus,
      settlement,
    },
    { status: 200 }
  );
}