import crypto from 'node:crypto';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { NextRequest, NextResponse } from 'next/server';
import { CurrencyCode, PaymentGateway } from '@/types/booking';
import { convertFromNGN } from '@/lib/pricing';
import { getMySqlPool } from '@/lib/db';

const VALID_GATEWAYS: ReadonlySet<PaymentGateway> = new Set(['Flutterwave']);
const VALID_CURRENCIES: ReadonlySet<CurrencyCode> = new Set([
  'NGN',
  'USD',
  'EUR',
  'GBP',
]);

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const FLUTTERWAVE_TIMEOUT_MS = 15_000;
const DEFAULT_PUBLIC_ORIGIN =
  'https://abmato-web-838665130277.us-east1.run.app';

interface InitializePaymentRequest {
  gateway?: PaymentGateway;
  amountNGN?: number;
  currency?: CurrencyCode;
  customerEmail?: string;
  customerName?: string;
  bookingReference?: string;
  redirectUrl?: string;
}

interface BookingHoldRow extends RowDataPacket {
  id: number;
  booking_reference: string;
  status: string;
  guest_email: string | null;
  guest_full_name: string | null;
  total_amount_ngn: number | string | null;
  display_currency: string | null;
  grand_total_minor: number | string | null;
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

function isDisallowedHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase();
  if (h === '0.0.0.0' || h === '::' || h === '[::]') return true;
  if (process.env.NODE_ENV === 'production') {
    return h === 'localhost' || h === '127.0.0.1';
  }
  return false;
}

function resolvePublicOrigin(request: NextRequest): string {
  const envCandidates = [
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.APP_URL,
    process.env.NEXT_PUBLIC_SITE_URL,
  ];

  for (const raw of envCandidates) {
    const trimmed = raw?.trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(
        trimmed.startsWith('http') ? trimmed : `https://${trimmed}`
      );
      if (!isDisallowedHost(parsed.hostname)) {
        return parsed.origin;
      }
    } catch {
      // Ignore malformed env URL
    }
  }

  const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  const forwardedProto =
    request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() || 'https';
  if (forwardedHost) {
    try {
      const parsed = new URL(`${forwardedProto}://${forwardedHost}`);
      if (!isDisallowedHost(parsed.hostname)) {
        return parsed.origin;
      }
    } catch {
      // Ignore malformed forwarded host
    }
  }

  try {
    const nextOrigin = new URL(request.nextUrl.origin);
    if (!isDisallowedHost(nextOrigin.hostname)) {
      return nextOrigin.origin;
    }
  } catch {
    // Ignore
  }

  return DEFAULT_PUBLIC_ORIGIN;
}

function getSafeRedirectUrl(
  request: NextRequest,
  candidate?: string
): string {
  const publicOrigin = resolvePublicOrigin(request);
  const fallback = `${publicOrigin}/?payment=flutterwave`;
  if (!candidate) return fallback;

  try {
    const parsed = new URL(candidate.trim());
    if (isDisallowedHost(parsed.hostname)) {
      return fallback;
    }
    const isAllowedScheme =
      parsed.protocol === 'https:' ||
      (process.env.NODE_ENV !== 'production' &&
        parsed.protocol === 'http:' &&
        (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1'));

    if (!isAllowedScheme) return fallback;

    const clean = new URL(`${publicOrigin}/`);
    clean.search = parsed.search || '?payment=flutterwave';
    return clean.toString();
  } catch {
    return fallback;
  }
}

function sanitizeReferenceSegment(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) || 'STAY';
}

async function bindPaymentReferenceToBooking(params: {
  bookingId: number;
  txRef: string;
  gateway: PaymentGateway;
  currency: CurrencyCode;
  amountNGN: number;
  chargedAmount: number;
}): Promise<void> {
  const pool = getMySqlPool();
  if (!pool) return;

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [existing] = await conn.query<RowDataPacket[]>(
      `SELECT id FROM payment_transactions WHERE payment_reference = ? LIMIT 1`,
      [params.txRef]
    );

    if (existing.length === 0) {
      await conn.execute<ResultSetHeader>(
        `INSERT INTO payment_transactions (
           booking_id, payment_reference, gateway, currency,
           amount_ngn, charged_amount, gateway_status
         ) VALUES (?, ?, ?, ?, ?, ?, 'PENDING')`,
        [
          params.bookingId,
          params.txRef,
          params.gateway,
          params.currency,
          params.amountNGN,
          params.chargedAmount,
        ]
      );
    }

    await conn.commit();
  } catch (err) {
    try {
      await conn.rollback();
    } catch {
      // Ignore rollback error
    }
    console.error(
      '[payments/initialize] bindPaymentReferenceToBooking failed:',
      err
    );
  } finally {
    conn.release();
  }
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

  const bookingReference =
    body.bookingReference?.trim().toUpperCase().slice(0, 64) ?? '';
  let bookingHold: BookingHoldRow | null = null;

  const pool = getMySqlPool();
  if (bookingReference && pool) {
    try {
      const [rows] = await pool.query<BookingHoldRow[]>(
        `SELECT b.id, b.booking_reference, b.status, b.guest_email,
                b.guest_full_name, b.total_amount_ngn, b.display_currency,
                bps.grand_total_minor
         FROM bookings b
         LEFT JOIN booking_price_snapshots bps ON bps.booking_id = b.id
         WHERE b.booking_reference = ?
         LIMIT 1`,
        [bookingReference]
      );

      if (rows.length > 0) {
        bookingHold = rows[0];
        if (
          bookingHold.status === 'CANCELLED' ||
          bookingHold.status === 'COMPLETED'
        ) {
          return NextResponse.json(
            {
              error: `Booking ${bookingReference} is ${bookingHold.status} and cannot accept payment.`,
            },
            { status: 409 }
          );
        }
      }
    } catch (err) {
      console.error('[payments/initialize] booking lookup failed:', err);
    }
  }

  const snapshotAmountNGN =
    bookingHold?.grand_total_minor !== null &&
    bookingHold?.grand_total_minor !== undefined
      ? Number(bookingHold.grand_total_minor) / 100
      : bookingHold?.total_amount_ngn !== null &&
        bookingHold?.total_amount_ngn !== undefined
      ? Number(bookingHold.total_amount_ngn)
      : null;

  const amountNGN =
    snapshotAmountNGN !== null && snapshotAmountNGN > 0
      ? snapshotAmountNGN
      : Number(body.amountNGN);

  if (!Number.isFinite(amountNGN) || amountNGN <= 0) {
    return NextResponse.json(
      { error: 'Amount in NGN must be greater than zero.' },
      { status: 400 }
    );
  }

  const customerEmail =
    body.customerEmail?.trim() || bookingHold?.guest_email?.trim() || '';
  if (!EMAIL_REGEX.test(customerEmail)) {
    return NextResponse.json(
      { error: 'A valid customer email address is required.' },
      { status: 400 }
    );
  }

  const customerName = (
    body.customerName?.trim() ||
    bookingHold?.guest_full_name?.trim() ||
    'Abmato Guest'
  ).slice(0, 120);

  const rawCurrency = (body.currency || bookingHold?.display_currency) as
    | CurrencyCode
    | undefined;
  const currency: CurrencyCode =
    rawCurrency && VALID_CURRENCIES.has(rawCurrency) ? rawCurrency : 'NGN';

  const roundedAmountNGN = Math.round(amountNGN);
  const chargedAmount = convertFromNGN(roundedAmountNGN, currency);
  const refSegment = sanitizeReferenceSegment(bookingReference);

  const headerKey = request.headers.get('idempotency-key')?.trim();
  const txRef = headerKey
    ? `FLW-${roundedAmountNGN}-${currency}-${refSegment}-${crypto
        .createHash('sha256')
        .update(`${bookingReference}:${headerKey}`)
        .digest('hex')
        .slice(0, 16)}`
    : `FLW-${roundedAmountNGN}-${currency}-${refSegment}-${crypto.randomUUID()}`;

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

    if (bookingHold) {
      await bindPaymentReferenceToBooking({
        bookingId: Number(bookingHold.id),
        txRef,
        gateway,
        currency,
        amountNGN: roundedAmountNGN,
        chargedAmount,
      });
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
        boundToHold: Boolean(bookingHold),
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