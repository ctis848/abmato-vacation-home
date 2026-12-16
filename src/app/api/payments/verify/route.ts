import { NextRequest, NextResponse } from 'next/server';
import { PaymentGateway } from '@/types/booking';

const VALID_GATEWAYS: PaymentGateway[] = ['Paystack', 'Flutterwave', 'Stripe'];

interface VerifyPaymentBody {
  gateway?: PaymentGateway;
  paymentReference?: string;
  amountNGN?: number;
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as VerifyPaymentBody;

    const gateway = body.gateway;
    const paymentReference = body.paymentReference?.trim() ?? '';
    const amountNGN = Number(body.amountNGN ?? 0);

    if (!gateway || !VALID_GATEWAYS.includes(gateway)) {
      return NextResponse.json(
        { error: 'Valid payment gateway is required for verification.' },
        { status: 400 }
      );
    }

    if (!paymentReference) {
      return NextResponse.json(
        { error: 'Payment reference is required for verification.' },
        { status: 400 }
      );
    }

    // Live Paystack verification when PAYSTACK_SECRET_KEY is present
    if (gateway === 'Paystack' && process.env.PAYSTACK_SECRET_KEY) {
      const verifyUrl = `https://api.paystack.co/transaction/verify/${encodeURIComponent(
        paymentReference
      )}`;
      const res = await fetch(verifyUrl, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}`,
        },
      });
      const data = await res.json();

      if (!res.ok || !data.status || data.data?.status !== 'success') {
        return NextResponse.json(
          {
            verified: false,
            error: data.message || 'Paystack payment could not be verified.',
          },
          { status: 402 }
        );
      }

      return NextResponse.json(
        {
          verified: true,
          liveGateway: true,
          gateway,
          paymentReference,
          amountNGN: Number(data.data?.amount ?? 0) / 100 || amountNGN,
          verifiedAt: new Date().toISOString(),
        },
        { status: 200 }
      );
    }

    // Sandbox / local verification response
    return NextResponse.json(
      {
        verified: true,
        liveGateway: false,
        gateway,
        paymentReference,
        amountNGN,
        verifiedAt: new Date().toISOString(),
      },
      { status: 200 }
    );
  } catch {
    return NextResponse.json(
      { error: 'Invalid payment verification payload.' },
      { status: 400 }
    );
  }
}