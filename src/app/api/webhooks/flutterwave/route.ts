import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createMySqlConnection } from '@/lib/db';
import { recordPaymentLog } from '@/app/api/payments/log/route';

const FLUTTERWAVE_TIMEOUT_MS = 15_000;
const MAX_PAYLOAD_BYTES = 256_000;

interface FlutterwaveWebhookPayload {
  event?: string;
  'event.type'?: string;
  data?: {
    id?: number | string;
    tx_ref?: string;
    flw_ref?: string;
    status?: string;
    currency?: string;
    amount?: number;
    payment_type?: string;
    customer?: {
      name?: string;
      email?: string;
    };
    meta?: {
      bookingReference?: string | null;
      displayCurrency?: string | null;
      chargedAmount?: number | null;
      location?: string | null;
    } | null;
  };
}

function getCleanEnv(name: string): string | null {
  const raw = process.env[name]?.trim();
  if (!raw) return null;
  const unquoted = raw.replace(/^["']|["']$/g, '').trim();
  return unquoted.length > 0 ? unquoted : null;
}

function verifyWebhookSignature(
  receivedHash: string | null,
  expectedHash: string
): boolean {
  if (!receivedHash) return false;
  const a = Buffer.from(receivedHash.trim(), 'utf8');
  const b = Buffer.from(expectedHash, 'utf8');
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

async function verifyTransactionWithFlutterwave(params: {
  secretKey: string;
  txRef: string;
  transactionId?: string;
}): Promise<{
  verified: boolean;
  status?: string;
  currency?: string;
  amount?: number;
  flwRef?: string;
  paymentType?: string;
}> {
  const verifyUrl =
    params.transactionId && /^\d+$/.test(params.transactionId)
      ? `https://api.flutterwave.com/v3/transactions/${encodeURIComponent(
          params.transactionId
        )}/verify`
      : `https://api.flutterwave.com/v3/transactions/verify_by_reference?tx_ref=${encodeURIComponent(
          params.txRef
        )}`;

  const res = await fetch(verifyUrl, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${params.secretKey}`,
      'Content-Type': 'application/json',
    },
    signal: AbortSignal.timeout(FLUTTERWAVE_TIMEOUT_MS),
  });

  if (!res.ok) {
    return { verified: false };
  }

  const json = (await res.json().catch(() => null)) as {
    status?: string;
    data?: {
      status?: string;
      currency?: string;
      amount?: number;
      flw_ref?: string;
      tx_ref?: string;
      payment_type?: string;
    };
  } | null;

  const tx = json?.data;
  if (json?.status !== 'success' || !tx) {
    return { verified: false };
  }

  return {
    verified: true,
    status: tx.status,
    currency: tx.currency,
    amount: tx.amount,
    flwRef: tx.flw_ref,
    paymentType: tx.payment_type,
  };
}

async function persistWebhookOutcomeToMySql(params: {
  txRef: string;
  bookingReference?: string | null;
  gatewayStatus: string;
  bookingStatus: 'CONFIRMED' | 'CANCELLED' | 'PENDING_PAYMENT';
  amountNgn: number;
  chargedAmount: number;
  currency: string;
  flwRef?: string;
}): Promise<boolean> {
  const conn = await createMySqlConnection();
  if (!conn) return false;

  try {
    await conn.beginTransaction();

    let bookingId: number | null = null;
    const resolvedBookingRef = params.bookingReference?.trim() || null;

    const [txRows] = await conn.execute(
      `SELECT id, booking_id FROM payment_transactions WHERE payment_reference = ? LIMIT 1`,
      [params.txRef]
    );

    if (Array.isArray(txRows) && txRows.length > 0) {
      const existingTx = txRows[0] as { id: number; booking_id: number | null };
      bookingId = existingTx.booking_id;

      await conn.execute(
        `UPDATE payment_transactions
         SET gateway = 'Flutterwave',
             gateway_status = ?,
             amount_ngn = CASE WHEN ? > 0 THEN ? ELSE amount_ngn END,
             charged_amount = CASE WHEN ? > 0 THEN ? ELSE charged_amount END
         WHERE id = ?`,
        [
          params.gatewayStatus,
          params.amountNgn,
          params.amountNgn,
          params.chargedAmount,
          params.chargedAmount,
          existingTx.id,
        ]
      );
    } else if (resolvedBookingRef) {
      const [bookingRows] = await conn.execute(
        `SELECT id FROM bookings WHERE booking_reference = ? LIMIT 1`,
        [resolvedBookingRef]
      );
      if (Array.isArray(bookingRows) && bookingRows.length > 0) {
        bookingId = Number((bookingRows[0] as { id: number }).id);
      }

      await conn.execute(
        `INSERT INTO payment_transactions (
          booking_id, payment_reference, gateway, currency,
          amount_ngn, charged_amount, gateway_status
        ) VALUES (?, ?, 'Flutterwave', ?, ?, ?, ?)`,
        [
          bookingId,
          params.txRef,
          params.currency,
          params.amountNgn,
          params.chargedAmount,
          params.gatewayStatus,
        ]
      );
    }

    if (bookingId !== null) {
      await conn.execute(`UPDATE bookings SET status = ? WHERE id = ?`, [
        params.bookingStatus,
        bookingId,
      ]);
    } else if (resolvedBookingRef) {
      await conn.execute(
        `UPDATE bookings SET status = ? WHERE booking_reference = ?`,
        [params.bookingStatus, resolvedBookingRef]
      );
    }

    await conn.commit();
    return true;
  } catch {
    await conn.rollback();
    throw new Error('Failed to persist Flutterwave webhook outcome.');
  } finally {
    await conn.end();
  }
}

export async function POST(request: NextRequest) {
  const webhookHash = getCleanEnv('FLUTTERWAVE_WEBHOOK_HASH');
  const secretKey = getCleanEnv('FLUTTERWAVE_SECRET_KEY');

  if (!webhookHash || !secretKey) {
    return NextResponse.json(
      { error: 'Webhook verification credentials are not configured.' },
      { status: 503 }
    );
  }

  const signature = request.headers.get('verif-hash');
  if (!verifyWebhookSignature(signature, webhookHash)) {
    return NextResponse.json(
      { error: 'Invalid webhook signature.' },
      { status: 401 }
    );
  }

  const rawBody = await request.text();
  if (!rawBody || Buffer.byteLength(rawBody, 'utf8') > MAX_PAYLOAD_BYTES) {
    return NextResponse.json(
      { error: 'Invalid webhook payload size.' },
      { status: 400 }
    );
  }

  let payload: FlutterwaveWebhookPayload;
  try {
    payload = JSON.parse(rawBody) as FlutterwaveWebhookPayload;
  } catch {
    return NextResponse.json(
      { error: 'Malformed JSON payload.' },
      { status: 400 }
    );
  }

  const txData = payload.data;
  const txRef = txData?.tx_ref?.trim() ?? '';
  if (!txRef) {
    return NextResponse.json(
      { error: 'Missing tx_ref in webhook.' },
      { status: 400 }
    );
  }

  const transactionId =
    txData?.id !== undefined && txData?.id !== null
      ? String(txData.id).trim()
      : undefined;

  let verification: Awaited<ReturnType<typeof verifyTransactionWithFlutterwave>>;
  try {
    verification = await verifyTransactionWithFlutterwave({
      secretKey,
      txRef,
      transactionId,
    });
  } catch (err) {
    const isTimeout = err instanceof DOMException && err.name === 'TimeoutError';
    return NextResponse.json(
      {
        error: isTimeout
          ? 'Gateway verification timed out.'
          : 'Gateway check failed.',
      },
      { status: isTimeout ? 504 : 502 }
    );
  }

  if (!verification.verified) {
    return NextResponse.json(
      { error: 'Unable to verify transaction with Flutterwave.' },
      { status: 502 }
    );
  }

  const settledStatus = (
    verification.status ??
    txData?.status ??
    ''
  ).toLowerCase();
  const currency = (
    verification.currency ??
    txData?.currency ??
    'NGN'
  ).toUpperCase();
  const amountNgn = Number(verification.amount ?? txData?.amount ?? 0);
  const displayCurrency = (
    txData?.meta?.displayCurrency ||
    currency ||
    'NGN'
  ).toUpperCase();
  const chargedAmount = Number(txData?.meta?.chargedAmount ?? amountNgn);

  const isSuccess = settledStatus === 'successful';
  const isFailed = settledStatus === 'failed' || settledStatus === 'cancelled';

  if (!isSuccess && !isFailed) {
    recordPaymentLog({
      id: `PAYLOG-${crypto.randomUUID()}`,
      paymentReference: txRef,
      bookingReference: txData?.meta?.bookingReference ?? null,
      source: 'WEBHOOK',
      gateway: 'Flutterwave',
      channel: verification.paymentType ?? txData?.payment_type ?? null,
      amountNGN: Number.isFinite(amountNgn) ? Math.round(amountNgn) : 0,
      currency: displayCurrency,
      status: 'PENDING',
      guestName: txData?.customer?.name ?? null,
      guestEmail: txData?.customer?.email ?? null,
      location: txData?.meta?.location ?? null,
      recordedAt: new Date().toISOString(),
    });
    return NextResponse.json(
      { received: true, ignored: true, status: settledStatus || 'pending' },
      { status: 200 }
    );
  }

  if (isSuccess && currency !== 'NGN') {
    return NextResponse.json(
      { error: 'Unexpected settlement currency.' },
      { status: 409 }
    );
  }

  const normalizedAmountNgn = Number.isFinite(amountNgn)
    ? Math.round(amountNgn)
    : 0;
  const normalizedChargedAmount = Number.isFinite(chargedAmount)
    ? chargedAmount
    : 0;

  try {
    const persisted = await persistWebhookOutcomeToMySql({
      txRef,
      bookingReference: txData?.meta?.bookingReference ?? null,
      gatewayStatus: isSuccess ? 'SUCCESS' : 'FAILED',
      bookingStatus: isSuccess ? 'CONFIRMED' : 'PENDING_PAYMENT',
      amountNgn: normalizedAmountNgn,
      chargedAmount: normalizedChargedAmount,
      currency: displayCurrency,
      flwRef: verification.flwRef ?? txData?.flw_ref,
    });

    recordPaymentLog({
      id: `PAYLOG-${crypto.randomUUID()}`,
      paymentReference: txRef,
      bookingReference: txData?.meta?.bookingReference ?? null,
      source: 'WEBHOOK',
      gateway: 'Flutterwave',
      channel: verification.paymentType ?? txData?.payment_type ?? null,
      amountNGN: normalizedAmountNgn,
      currency: displayCurrency,
      status: isSuccess ? 'SUCCESS' : 'FAILED',
      guestName: txData?.customer?.name ?? null,
      guestEmail: txData?.customer?.email ?? null,
      location: txData?.meta?.location ?? null,
      recordedAt: new Date().toISOString(),
    });

    return NextResponse.json(
      {
        received: true,
        verified: true,
        persisted,
        txRef,
        status: isSuccess ? 'CONFIRMED' : 'PENDING_PAYMENT',
      },
      { status: 200 }
    );
  } catch {
    return NextResponse.json(
      { error: 'Database persistence error.' },
      { status: 500 }
    );
  }
}