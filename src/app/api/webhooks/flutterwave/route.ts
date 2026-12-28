import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { recordPaymentLog } from '@/app/api/payments/log/route';
import { settleFlutterwavePaymentInMySql } from '@/lib/pms/settleFlutterwavePayment';
import { resolveTenantContext } from '@/lib/tenant-context';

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
      tenantSlug?: string | null;
      tenantId?: string | null;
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

  const tenantContext = await resolveTenantContext(request).catch(() => null);
  const rawTenant = tenantContext as unknown as {
    tenantId?: string;
    tenant?: { id?: string };
  } | null;
  const resolvedTenantId =
    rawTenant?.tenant?.id ??
    rawTenant?.tenantId ??
    txData?.meta?.tenantId ??
    null;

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

  const isSuccess = settledStatus === 'successful';
  const isFailed = settledStatus === 'failed' || settledStatus === 'cancelled';

  const normalizedAmountNgn = Number.isFinite(amountNgn)
    ? Math.round(amountNgn)
    : 0;

  if (!isSuccess && !isFailed) {
    recordPaymentLog({
      id: `PAYLOG-${crypto.randomUUID()}`,
      paymentReference: txRef,
      bookingReference: txData?.meta?.bookingReference ?? null,
      source: 'WEBHOOK',
      gateway: 'Flutterwave',
      channel: verification.paymentType ?? txData?.payment_type ?? null,
      amountNGN: normalizedAmountNgn,
      currency: displayCurrency,
      status: 'PENDING',
      guestName: txData?.customer?.name ?? null,
      guestEmail: txData?.customer?.email ?? null,
      location: txData?.meta?.location ?? null,
      recordedAt: new Date().toISOString(),
    });
    return NextResponse.json(
      {
        received: true,
        ignored: true,
        tenantId: resolvedTenantId,
        status: settledStatus || 'pending',
      },
      { status: 200 }
    );
  }

  if (isSuccess && currency !== 'NGN') {
    return NextResponse.json(
      { error: 'Unexpected settlement currency.' },
      { status: 409 }
    );
  }

  const gatewayStatus = isSuccess ? 'SUCCESS' : 'FAILED';
  const providerRef =
    verification.flwRef ?? txData?.flw_ref ?? transactionId ?? txRef;

  try {
    const settlement = await settleFlutterwavePaymentInMySql({
      paymentReference: txRef,
      transactionId: providerRef,
      bookingReference: txData?.meta?.bookingReference ?? null,
      amountNGN: normalizedAmountNgn,
      currency: displayCurrency,
      channel: verification.paymentType ?? txData?.payment_type ?? null,
      gatewayStatus,
      source: 'WEBHOOK',
      guestName: txData?.customer?.name ?? null,
      guestEmail: txData?.customer?.email ?? null,
      location: txData?.meta?.location ?? null,
    });

    recordPaymentLog({
      id: `PAYLOG-${crypto.randomUUID()}`,
      paymentReference: txRef,
      bookingReference:
        settlement.bookingReference ?? txData?.meta?.bookingReference ?? null,
      source: 'WEBHOOK',
      gateway: 'Flutterwave',
      channel: verification.paymentType ?? txData?.payment_type ?? null,
      amountNGN: normalizedAmountNgn,
      currency: displayCurrency,
      status: gatewayStatus,
      guestName: txData?.customer?.name ?? null,
      guestEmail: txData?.customer?.email ?? null,
      location: txData?.meta?.location ?? null,
      recordedAt: new Date().toISOString(),
    });

    if (!settlement.settled && isSuccess && settlement.error) {
      return NextResponse.json(
        {
          received: true,
          verified: true,
          persisted: false,
          tenantId: resolvedTenantId,
          txRef,
          bookingReference: settlement.bookingReference,
          status: settlement.bookingStatus ?? 'PENDING_PAYMENT',
          warning: settlement.error,
        },
        { status: 200 }
      );
    }

    return NextResponse.json(
      {
        received: true,
        verified: true,
        persisted: settlement.settled || settlement.alreadySettled,
        alreadySettled: settlement.alreadySettled,
        ledgerInserted: settlement.ledgerInserted,
        tenantId: resolvedTenantId,
        txRef,
        bookingReference: settlement.bookingReference,
        status:
          settlement.bookingStatus ??
          (isSuccess ? 'CONFIRMED' : 'PENDING_PAYMENT'),
      },
      { status: 200 }
    );
  } catch (err) {
    console.error('[webhooks/flutterwave] settlement failed:', err);
    return NextResponse.json(
      { error: 'Database persistence error.' },
      { status: 500 }
    );
  }
}