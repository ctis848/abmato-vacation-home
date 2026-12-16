import { NextRequest, NextResponse } from 'next/server';
import { CurrencyCode, PaymentGateway } from '@/types/booking';
import { convertFromNGN } from '@/lib/pricing';

const VALID_GATEWAYS: PaymentGateway[] = ['Paystack', 'Flutterwave', 'Stripe'];
const VALID_CURRENCIES: CurrencyCode[] = ['NGN', 'USD', 'EUR', 'GBP'];

interface InitializePaymentRequest {
  gateway?: PaymentGateway;
  amountNGN?: number;
  currency?: CurrencyCode;
  customerEmail?: string;
  customerName?: string;
  bookingReference?: string;
}

function getCleanPaystackSecretKey(): string | null {
  const raw = process.env.PAYSTACK_SECRET_KEY?.trim();
  if (!raw) return null;
  const unquoted = raw.replace(/^["']|["']$/g, '').trim();
  if (unquoted.startsWith('sk_test_') || unquoted.startsWith('sk_live_')) {
    return unquoted;
  }
  return null;
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as InitializePaymentRequest;

    const gateway = body.gateway ?? 'Paystack';
    const amountNGN = Number(body.amountNGN ?? 0);
    const customerEmail = body.customerEmail?.trim() ?? '';
    const customerName = body.customerName?.trim() ?? 'Abmato Guest';
    const bookingReference = body.bookingReference?.trim() ?? '';
    const currency: CurrencyCode =
      body.currency && VALID_CURRENCIES.includes(body.currency)
        ? body.currency
        : 'NGN';

    if (!VALID_GATEWAYS.includes(gateway)) {
      return NextResponse.json(
        { error: 'Select a valid gateway: Paystack, Flutterwave, or Stripe.' },
        { status: 400 }
      );
    }

    if (!Number.isFinite(amountNGN) || amountNGN <= 0) {
      return NextResponse.json(
        { error: 'Amount in NGN must be greater than zero.' },
        { status: 400 }
      );
    }

    if (!customerEmail) {
      return NextResponse.json(
        { error: 'Customer email is required to initialize payment.' },
        { status: 400 }
      );
    }

    const chargedAmount = convertFromNGN(amountNGN, currency);
    const txRef = `PAYSTACK-${Math.round(amountNGN)}-${currency}-${bookingReference || 'STAY'}`;
    const paystackKey = getCleanPaystackSecretKey();

    if (gateway === 'Paystack' && paystackKey) {
      const paystackAmountSubunit = Math.round(amountNGN * 100);
      const res = await fetch(
        'https://api.paystack.co/transaction/initialize',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${paystackKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            email: customerEmail,
            amount: String(paystackAmountSubunit),
            currency: 'NGN',
            reference: txRef,
            metadata: {
              customerName,
              bookingReference,
              displayCurrency: currency,
            },
          }),
        }
      );

      const data = await res.json();
      if (res.ok && data?.status) {
        return NextResponse.json(
          {
            initialized: true,
            liveGateway: true,
            gateway: 'Paystack',
            paymentReference: data.data?.reference ?? txRef,
            authorizationUrl: data.data?.authorization_url ?? null,
            chargedAmount,
            currency,
          },
          { status: 200 }
        );
      }
    }

    return NextResponse.json(
      {
        initialized: true,
        liveGateway: false,
        gateway,
        paymentReference: txRef,
        authorizationUrl: null,
        amountNGN,
        chargedAmount,
        currency,
        customerEmail,
        bookingReference: bookingReference || null,
      },
      { status: 200 }
    );
  } catch {
    return NextResponse.json(
      { error: 'Invalid payment initialization payload.' },
      { status: 400 }
    );
  }
}