import { NextRequest, NextResponse } from 'next/server';
import { ABMATO_PROPERTIES } from '@/data/properties';
import {
  calculateBookingQuote,
  calculateNights,
  convertFromNGN,
  isDateRangeAvailable,
} from '@/lib/pricing';
import {
  BookingRecord,
  CurrencyCode,
  GuestInfo,
  PaymentGateway,
  PropertyUnit,
} from '@/types/booking';

const VALID_GATEWAYS: PaymentGateway[] = ['Paystack', 'Flutterwave', 'Stripe'];
const VALID_CURRENCIES: CurrencyCode[] = ['NGN', 'USD', 'EUR', 'GBP'];

// In-memory store used immediately and as fallback when MySQL is not yet connected
const confirmedBookings: BookingRecord[] = [];

interface CreateBookingRequestBody {
  unitId?: string;
  checkIn?: string;
  checkOut?: string;
  guests?: number;
  gateway?: PaymentGateway;
  currency?: CurrencyCode;
  guest?: Partial<GuestInfo>;
}

function getEffectiveUnitAvailability(unit: PropertyUnit): PropertyUnit {
  const bookedRanges = confirmedBookings
    .filter((b) => b.unit.id === unit.id && b.status === 'CONFIRMED')
    .map((b) => ({
      checkIn: b.quote.checkIn,
      checkOut: b.quote.checkOut,
    }));

  return {
    ...unit,
    blockedDateRanges: [...unit.blockedDateRanges, ...bookedRanges],
  };
}

async function tryPersistToMySql(
  record: BookingRecord,
  displayCurrency: CurrencyCode
): Promise<boolean> {
  const host = process.env.DATABASE_HOST?.trim();
  const database = process.env.DATABASE_NAME?.trim();
  const user = process.env.DATABASE_USER?.trim();

  if (!host || !database || !user) {
    return false;
  }

  try {
    const mysqlModule = await Function(
      'name',
      'return import(name);'
    )('mysql2/promise');

    const connection = await mysqlModule.createConnection({
      host,
      port: Number(process.env.DATABASE_PORT || 3306),
      database,
      user,
      password: process.env.DATABASE_PASSWORD ?? '',
    });

    try {
      await connection.beginTransaction();

      const [insertBookingResult] = await connection.execute(
        `INSERT INTO bookings (
          booking_reference, unit_id, guest_full_name, guest_email, guest_phone,
          guest_country, special_requests, check_in, check_out, nights, guests,
          nightly_subtotal_ngn, cleaning_fee_ngn, service_fee_ngn, tax_ngn,
          total_amount_ngn, display_currency, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          record.bookingReference,
          record.unit.id,
          record.guest.fullName,
          record.guest.email,
          record.guest.phone,
          record.guest.country,
          record.guest.specialRequests ?? null,
          record.quote.checkIn,
          record.quote.checkOut,
          record.quote.nights,
          record.quote.guests,
          record.quote.nightlySubtotalNGN,
          record.quote.cleaningFeeNGN,
          record.quote.serviceFeeNGN,
          record.quote.taxNGN,
          record.quote.totalAmountNGN,
          displayCurrency,
          record.status,
        ]
      );

      const bookingId = insertBookingResult.insertId;
      const chargedAmount = convertFromNGN(
        record.quote.totalAmountNGN,
        displayCurrency
      );

      await connection.execute(
        `INSERT INTO payment_transactions (
          booking_id, payment_reference, gateway, currency,
          amount_ngn, charged_amount, gateway_status
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          bookingId,
          record.paymentReference,
          record.gateway,
          displayCurrency,
          record.quote.totalAmountNGN,
          chargedAmount,
          'SUCCESS',
        ]
      );

      await connection.commit();
      return true;
    } catch {
      await connection.rollback();
      return false;
    } finally {
      await connection.end();
    }
  } catch {
    return false;
  }
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const reference = searchParams.get('reference')?.trim();
  const email = searchParams.get('email')?.trim();

  if (reference) {
    const match = confirmedBookings.find(
      (b) => b.bookingReference.toLowerCase() === reference.toLowerCase()
    );
    if (!match) {
      return NextResponse.json(
        { error: `No booking found for reference ${reference}.` },
        { status: 404 }
      );
    }
    return NextResponse.json({ booking: match }, { status: 200 });
  }

  if (email) {
    const matches = confirmedBookings.filter(
      (b) => b.guest.email.toLowerCase() === email.toLowerCase()
    );
    return NextResponse.json(
      {
        count: matches.length,
        bookings: matches,
      },
      { status: 200 }
    );
  }

  return NextResponse.json(
    {
      count: confirmedBookings.length,
      bookings: confirmedBookings,
    },
    { status: 200 }
  );
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as CreateBookingRequestBody;

    const unitId = body.unitId?.trim();
    const checkIn = body.checkIn?.trim() ?? '';
    const checkOut = body.checkOut?.trim() ?? '';
    const guests = Number(body.guests ?? 0);
    const gateway = body.gateway;
    const displayCurrency: CurrencyCode =
      body.currency && VALID_CURRENCIES.includes(body.currency)
        ? body.currency
        : 'NGN';

    if (!unitId) {
      return NextResponse.json(
        { error: 'Property unit ID is required.' },
        { status: 400 }
      );
    }

    const baseUnit = ABMATO_PROPERTIES.find((item) => item.id === unitId);
    if (!baseUnit) {
      return NextResponse.json(
        { error: 'Selected room or vacation apartment does not exist.' },
        { status: 404 }
      );
    }

    if (!gateway || !VALID_GATEWAYS.includes(gateway)) {
      return NextResponse.json(
        {
          error:
            'Select a valid payment gateway (Paystack, Flutterwave, or Stripe).',
        },
        { status: 400 }
      );
    }

    if (!Number.isInteger(guests) || guests < 1 || guests > baseUnit.maxGuests) {
      return NextResponse.json(
        { error: `Guest count must be between 1 and ${baseUnit.maxGuests}.` },
        { status: 400 }
      );
    }

    const nights = calculateNights(checkIn, checkOut);
    if (nights <= 0) {
      return NextResponse.json(
        {
          error:
            'Check-out date must be at least 1 night after check-in date.',
        },
        { status: 400 }
      );
    }

    const unitWithLiveLocks = getEffectiveUnitAvailability(baseUnit);
    const availability = isDateRangeAvailable(
      unitWithLiveLocks,
      checkIn,
      checkOut
    );
    if (!availability.available) {
      return NextResponse.json(
        {
          error: availability.reason || 'Selected dates are no longer available.',
        },
        { status: 409 }
      );
    }

    const fullName = body.guest?.fullName?.trim() ?? '';
    const email = body.guest?.email?.trim() ?? '';
    const phone = body.guest?.phone?.trim() ?? '';
    const country = body.guest?.country?.trim() || 'Nigeria';
    const specialRequests = body.guest?.specialRequests?.trim() || undefined;

    if (!fullName || !email || !phone) {
      return NextResponse.json(
        {
          error:
            'Guest full name, email address, and phone number are required.',
        },
        { status: 400 }
      );
    }

    const quote = calculateBookingQuote(baseUnit, checkIn, checkOut, guests);

    const now = new Date();
    const randomSuffix = Math.floor(100000 + Math.random() * 900000);
    const bookingReference = `ABM-${now.getFullYear()}-${randomSuffix}`;
    const paymentReference = `${gateway.toUpperCase()}-TX-${randomSuffix}`;

    const record: BookingRecord = {
      bookingReference,
      unit: baseUnit,
      guest: {
        fullName,
        email,
        phone,
        country,
        specialRequests,
      },
      quote,
      gateway,
      paymentReference,
      status: 'CONFIRMED',
      createdAt: now.toISOString(),
    };

    const persistedToDatabase = await tryPersistToMySql(
      record,
      displayCurrency
    );
    confirmedBookings.unshift(record);

    return NextResponse.json(
      {
        message: 'Reservation confirmed and payment recorded.',
        persistedToDatabase,
        booking: record,
      },
      { status: 201 }
    );
  } catch {
    return NextResponse.json(
      { error: 'Invalid booking request payload.' },
      { status: 400 }
    );
  }
}