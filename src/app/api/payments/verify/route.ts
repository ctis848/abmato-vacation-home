import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { PaymentGateway } from '@/types/booking';
import { recordPaymentLog } from '@/app/api/payments/log/route';
import { settleFlutterwavePaymentInMySql } from '@/lib/pms/settleFlutterwavePayment';

const VALID_GATEWAYS: ReadonlySet<PaymentGateway> = new Set(['Flutterwave']);
const REFERENCE_REGEX = /^[A-Za-z0-9._-]{4,160}$/;
const FLUTTERWAVE_TIMEOUT_MS = 15_000;

interface VerifyPaymentBody {
  gateway?: PaymentGateway;
  paymentReference?: string;
  bookingReference?: string;
  unitId?: string;
  amountNGN?: number;
  transactionId?: string | number;
  guestName?: string;
  guestEmail?: string;
  location?: string;
  source?: 'INITIAL_BOOKING' | 'WALK_IN' | 'VERIFY_CALLBACK';
}

interface FlutterwaveTxData {
  id?: number | string;
  tx_ref?: string;
  status?: string;
  currency?: string;
  amount?: number;
  payment_type?: string;
  customer?: {
    name?: string | null;
    email?: string | null;
  } | null;
  meta?: {
    bookingReference?: string | null;
    unitId?: string | null;
    location?: string | null;
  } | null;
}

function jsonNoStore(body: Record<string, unknown>, status: number) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });
}

function getFlutterwaveSecretKey(): string | null {
  const raw = process.env.FLUTTERWAVE_SECRET_KEY?.trim();
  if (!raw) return null;

  const unquoted = raw.replace(/^["']|["']$/g, '').trim();
  if (!unquoted || /^FLWPUBK/i.test(unquoted)) {
    return null;
  }
  return unquoted;
}

export async function POST(request: NextRequest) {
  let body: VerifyPaymentBody;
  try {
    body = (await request.json()) as VerifyPaymentBody;
  } catch {
    return jsonNoStore(
      { verified: false, error: 'Invalid payment verification payload.' },
      400
    );
  }

  const gateway: PaymentGateway = body.gateway ?? 'Flutterwave';
  if (!VALID_GATEWAYS.has(gateway)) {
    return jsonNoStore(
      { verified: false, error: 'Only Flutterwave payments can be verified.' },
      400
    );
  }

  const secretKey = getFlutterwaveSecretKey();
  if (!secretKey) {
    return jsonNoStore(
      { verified: false, error: 'Payment gateway is not configured.' },
      503
    );
  }

  const paymentReference = body.paymentReference?.trim() ?? '';
  if (!paymentReference || !REFERENCE_REGEX.test(paymentReference)) {
    return jsonNoStore(
      { verified: false, error: 'A valid payment reference is required.' },
      400
    );
  }

  const expectedAmountNGN =
    body.amountNGN !== undefined ? Number(body.amountNGN) : undefined;
  if (
    expectedAmountNGN !== undefined &&
    (!Number.isFinite(expectedAmountNGN) || expectedAmountNGN <= 0)
  ) {
    return jsonNoStore(
      { verified: false, error: 'Expected amount must be positive.' },
      400
    );
  }

  const transactionId =
    body.transactionId !== undefined && body.transactionId !== null
      ? String(body.transactionId).trim()
      : '';

  try {
    let resolvedTxId =
      transactionId && /^\d+$/.test(transactionId) ? transactionId : '';

    if (!resolvedTxId) {
      const searchRes = await fetch(
        `https://api.flutterwave.com/v3/transactions?tx_ref=${encodeURIComponent(
          paymentReference
        )}`,
        {
          method: 'GET',
          cache: 'no-store',
          headers: {
            Authorization: `Bearer ${secretKey}`,
            Accept: 'application/json',
          },
          signal: AbortSignal.timeout(FLUTTERWAVE_TIMEOUT_MS),
        }
      );

      if (!searchRes.ok) {
        console.error('[payments/verify] search failed:', {
          status: searchRes.status,
          paymentReference,
        });
      }

      const searchJson = (await searchRes.json().catch(() => null)) as {
        status?: string;
        data?: FlutterwaveTxData[];
      } | null;

      const matchedTx = Array.isArray(searchJson?.data)
        ? searchJson.data.find(
            (item) =>
              String(item.tx_ref || '') === paymentReference &&
              String(item.status || '').toLowerCase() === 'successful'
          ) ?? searchJson.data[0]
        : null;

      if (matchedTx?.id !== undefined && matchedTx?.id !== null) {
        resolvedTxId = String(matchedTx.id);
      }
    }

    if (!resolvedTxId) {
      return jsonNoStore(
        {
          verified: false,
          error: 'No Flutterwave transaction ID found for reference.',
        },
        404
      );
    }

    const res = await fetch(
      `https://api.flutterwave.com/v3/transactions/${encodeURIComponent(
        resolvedTxId
      )}/verify`,
      {
        method: 'GET',
        cache: 'no-store',
        headers: {
          Authorization: `Bearer ${secretKey}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(FLUTTERWAVE_TIMEOUT_MS),
      }
    );

    const data = (await res.json().catch(() => null)) as {
      status?: string;
      message?: string;
      data?: FlutterwaveTxData;
    } | null;

    const tx = data?.data;
    if (!res.ok || data?.status !== 'success' || tx?.status !== 'successful') {
      console.error('[payments/verify] gateway rejected:', {
        httpStatus: res.status,
        apiStatus: data?.status,
        txStatus: tx?.status,
        message: data?.message,
        paymentReference,
        resolvedTxId,
      });

      const statusCode =
        res.status === 401 || res.status === 403
          ? 502
          : res.status >= 400 && res.status < 500
          ? res.status
          : 402;

      recordPaymentLog({
        id: `PAYLOG-${crypto.randomUUID()}`,
        paymentReference,
        bookingReference:
          body.bookingReference ?? tx?.meta?.bookingReference ?? null,
        source: body.source ?? 'VERIFY_CALLBACK',
        gateway: 'Flutterwave',
        channel: tx?.payment_type ?? null,
        amountNGN: Math.round(expectedAmountNGN ?? 0),
        currency: (tx?.currency ?? 'NGN').toUpperCase(),
        status: 'FAILED',
        guestName: body.guestName ?? tx?.customer?.name ?? null,
        guestEmail: body.guestEmail ?? tx?.customer?.email ?? null,
        location: body.location ?? tx?.meta?.location ?? null,
        recordedAt: new Date().toISOString(),
      });

      return jsonNoStore(
        {
          verified: false,
          error:
            res.status === 401 || res.status === 403
              ? 'Payment gateway authentication failed.'
              : data?.message || 'Flutterwave payment could not be verified.',
        },
        statusCode
      );
    }

    if (tx.tx_ref && tx.tx_ref !== paymentReference) {
      return jsonNoStore(
        { verified: false, error: 'Payment reference mismatch.' },
        409
      );
    }

    if (tx.currency && tx.currency.toUpperCase() !== 'NGN') {
      return jsonNoStore(
        { verified: false, error: 'Unexpected settlement currency.' },
        409
      );
    }

    const settledAmountNGN = Number(tx.amount);
    if (!Number.isFinite(settledAmountNGN) || settledAmountNGN <= 0) {
      return jsonNoStore(
        { verified: false, error: 'Invalid settled amount from gateway.' },
        409
      );
    }

    if (
      expectedAmountNGN !== undefined &&
      settledAmountNGN < Math.round(expectedAmountNGN)
    ) {
      return jsonNoStore(
        { verified: false, error: 'Paid amount is less than booking total.' },
        409
      );
    }

    const finalTxId =
      tx.id !== undefined && tx.id !== null ? String(tx.id) : resolvedTxId;

    const verifiedAt = new Date().toISOString();
    const logSource = body.source ?? 'VERIFY_CALLBACK';
    const resolvedBookingRef =
      body.bookingReference ?? tx.meta?.bookingReference ?? null;
    const resolvedUnitId = body.unitId ?? tx.meta?.unitId ?? null;
    const resolvedLocation = body.location ?? tx.meta?.location ?? null;
    const resolvedGuestName = body.guestName ?? tx.customer?.name ?? null;
    const resolvedGuestEmail = body.guestEmail ?? tx.customer?.email ?? null;

    const settlement = await settleFlutterwavePaymentInMySql({
      paymentReference,
      transactionId: finalTxId,
      bookingReference: resolvedBookingRef,
      unitId: resolvedUnitId,
      amountNGN: settledAmountNGN,
      currency: 'NGN',
      channel: tx.payment_type ?? null,
      gatewayStatus: 'SUCCESS',
      source: 'VERIFY_CALLBACK',
      guestName: resolvedGuestName,
      guestEmail: resolvedGuestEmail,
      location: resolvedLocation,
    });

    const persisted = settlement.settled || settlement.alreadySettled;

    recordPaymentLog({
      id: `PAYLOG-${crypto.randomUUID()}`,
      paymentReference,
      bookingReference: settlement.bookingReference ?? resolvedBookingRef,
      source: logSource,
      gateway: 'Flutterwave',
      channel: tx.payment_type ?? null,
      amountNGN: Math.round(settledAmountNGN),
      currency: 'NGN',
      status: persisted ? 'SUCCESS' : 'FAILED',
      guestName: resolvedGuestName,
      guestEmail: resolvedGuestEmail,
      location: resolvedLocation,
      recordedAt: verifiedAt,
    });

    if (!persisted) {
      console.error('[payments/verify] MySQL settlement failed:', {
        paymentReference,
        transactionId: finalTxId,
        error: settlement.error,
      });

      return jsonNoStore(
        {
          verified: true,
          persisted: false,
          liveGateway: true,
          gateway: 'Flutterwave',
          paymentReference,
          transactionId: finalTxId,
          bookingReference: settlement.bookingReference ?? resolvedBookingRef,
          bookingStatus: settlement.bookingStatus ?? 'PENDING_PAYMENT',
          amountNGN: settledAmountNGN,
          verifiedAt,
          error: settlement.error || 'Failed to persist booking in MySQL.',
          settlement,
        },
        500
      );
    }

    return jsonNoStore(
      {
        verified: true,
        persisted: true,
        liveGateway: true,
        gateway: 'Flutterwave',
        paymentReference,
        transactionId: finalTxId,
        bookingReference: settlement.bookingReference ?? resolvedBookingRef,
        bookingStatus: settlement.bookingStatus ?? 'CONFIRMED',
        amountNGN: settledAmountNGN,
        verifiedAt,
        settlement,
      },
      200
    );
  } catch (err) {
    const isTimeout =
      err instanceof DOMException && err.name === 'TimeoutError';
    console.error('[payments/verify] failed:', {
      paymentReference,
      transactionId,
      isTimeout,
      err,
    });
    return jsonNoStore(
      {
        verified: false,
        error: isTimeout
          ? 'Payment verification timed out. Please try again.'
          : 'Unable to reach payment gateway for verification.',
      },
      isTimeout ? 504 : 502
    );
  }
}