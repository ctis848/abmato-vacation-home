import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { CurrencyCode, PaymentGateway } from '@/types/booking';
import { convertFromNGN } from '@/lib/pricing';

const VALID_GATEWAYS: ReadonlySet<PaymentGateway> = new Set(['Flutterwave']);
const VALID_CURRENCIES: ReadonlySet<CurrencyCode> = new Set([
  'NGN',
  'USD',
  'EUR',
  'GBP',
]);

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const FLUTTERWAVE_TIMEOUT_MS = 15_000;

interface InitializePaymentRequest {
  gateway?: PaymentGateway;
  amountNGN?: number;
  currency?: CurrencyCode;
  customerEmail?: string;
  customerName?: string;
  bookingReference?: string;
  redirectUrl?: string;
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

function getSafeRedirectUrl(
  request: NextRequest,
  candidate?: string
): string {
  const fallback = `${request.nextUrl.origin}/?payment=flutterwave`;
  if (!candidate) return fallback;

  try {
    const parsed = new URL(candidate.trim());
    const allowedOrigin = new URL(request.nextUrl.origin);
    const isSameOrigin = parsed.origin === allowedOrigin.origin;
    const isAllowedScheme =
      parsed.protocol === 'https:' ||
      (process.env.NODE_ENV !== 'production' &&
        parsed.protocol === 'http:' &&
        (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1'));

    return isSameOrigin && isAllowedScheme ? parsed.toString() : fallback;
  } catch {
    return fallback;
  }
}

function sanitizeReferenceSegment(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) || 'STAY';
}

export async function POST(request: NextRequest) {
  let body: InitializePaymentRequest;
  try {
    body = (await request.json()) as InitializePaymentRequest;
  } catch {
    return NextResponse.json(
      { error: 'Invalid payment initialization payload.' },
      { status: 400 }
    );
  }

  const gateway: PaymentGateway = body.gateway ?? 'Flutterwave';
  if (!VALID_GATEWAYS.has(gateway)) {
    return NextResponse.json(
      { error: 'Only Flutterwave is supported as a payment gateway.' },
      { status: 400 }
    );
  }

  const secretKey = getFlutterwaveSecretKey();
  if (!secretKey) {
    return NextResponse.json(
      { error: 'Payment gateway is not configured.' },
      { status: 503 }
    );
  }

  const amountNGN = Number(body.amountNGN);
  if (!Number.isFinite(amountNGN) || amountNGN <= 0) {
    return NextResponse.json(
      { error: 'Amount in NGN must be greater than zero.' },
      { status: 400 }
    );
  }

  const customerEmail = body.customerEmail?.trim() ?? '';
  if (!EMAIL_REGEX.test(customerEmail)) {
    return NextResponse.json(
      { error: 'A valid customer email address is required.' },
      { status: 400 }
    );
  }

  const customerName =
    (body.customerName?.trim() || 'Abmato Guest').slice(0, 120);
  const bookingReference = body.bookingReference?.trim().slice(0, 64) ?? '';
  const currency: CurrencyCode =
    body.currency && VALID_CURRENCIES.has(body.currency)
      ? body.currency
      : 'NGN';

  const roundedAmountNGN = Math.round(amountNGN);
  const chargedAmount = convertFromNGN(roundedAmountNGN, currency);
  const refSegment = sanitizeReferenceSegment(bookingReference);
  const txRef = `FLW-${roundedAmountNGN}-${currency}-${refSegment}-${crypto.randomUUID()}`;
  const redirectUrl = getSafeRedirectUrl(request, body.redirectUrl);

  try {
    const res = await fetch('https://api.flutterwave.com/v3/payments', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secretKey}`,
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(FLUTTERWAVE_TIMEOUT_MS),
      body: JSON.stringify({
        tx_ref: txRef,
        amount: roundedAmountNGN,
        currency: 'NGN',
        redirect_url: redirectUrl,
        customer: {
          email: customerEmail,
          name: customerName,
        },
        meta: {
          customerName,
          bookingReference: bookingReference || null,
          displayCurrency: currency,
          chargedAmount,
        },
        customizations: {
          title: 'Abmato Vacation Home',
          description: bookingReference
            ? `Stay Reservation ${bookingReference}`
            : 'Abmato Vacation Home Reservation',
        },
      }),
    });

    const data = (await res.json().catch(() => null)) as {
      status?: string;
      message?: string;
      data?: { link?: string };
    } | null;

    const checkoutLink = data?.data?.link;
    if (!res.ok || data?.status !== 'success' || !checkoutLink) {
      const statusCode =
        res.status === 401 || res.status === 403
          ? 502
          : res.status >= 400 && res.status < 500
          ? res.status
          : 502;

      return NextResponse.json(
        {
          error:
            res.status === 401 || res.status === 403
              ? 'Payment gateway authentication failed.'
              : data?.message || 'Unable to initialize Flutterwave checkout.',
        },
        { status: statusCode }
      );
    }

    return NextResponse.json(
      {
        initialized: true,
        liveGateway: true,
        gateway: 'Flutterwave',
        paymentReference: txRef,
        authorizationUrl: checkoutLink,
        amountNGN: roundedAmountNGN,
        chargedAmount,
        currency,
        customerEmail,
        bookingReference: bookingReference || null,
      },
      { status: 200 }
    );
  } catch (err) {
    const isTimeout =
      err instanceof DOMException && err.name === 'TimeoutError';
    return NextResponse.json(
      {
        error: isTimeout
          ? 'Payment gateway timed out. Please try again.'
          : 'Unable to reach payment gateway.',
      },
      { status: isTimeout ? 504 : 502 }
    );
  }
}