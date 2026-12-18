import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { ABMATO_PROPERTIES } from '@/data/properties';
import { createMySqlConnection } from '@/lib/db';
import {
  calculateBookingQuote,
  calculateNights,
  convertFromNGN,
  isDateRangeAvailable,
} from '@/lib/pricing';
import { recordPaymentLog } from '@/app/api/payments/log/route';
import {
  BookingRecord,
  CurrencyCode,
  GuestInfo,
  PaymentGateway,
  PropertyUnit,
} from '@/types/booking';

const VALID_GATEWAYS: PaymentGateway[] = ['Flutterwave'];
const VALID_CURRENCIES: CurrencyCode[] = ['NGN', 'USD', 'EUR', 'GBP'];

const confirmedBookings: BookingRecord[] = [];

interface CreateBookingRequestBody {
  unitId?: string;
  checkIn?: string;
  checkOut?: string;
  guests?: number;
  gateway?: PaymentGateway;
  paymentReference?: string;
  currency?: CurrencyCode;
  displayCurrency?: CurrencyCode;
  bookingSource?: 'INITIAL_BOOKING' | 'WALK_IN';
  guest?: Partial<GuestInfo>;
}

interface MySqlBookingRow {
  booking_reference: string;
  unit_id: string;
  guest_full_name: string;
  guest_email: string;
  guest_phone: string;
  guest_country: string;
  special_requests: string | null;
  check_in: string;
  check_out: string;
  nights: number;
  guests: number;
  nightly_subtotal_ngn: number;
  cleaning_fee_ngn: number;
  service_fee_ngn: number;
  tax_ngn: number;
  total_amount_ngn: number;
  status: BookingRecord['status'];
  created_at: string | Date;
  payment_reference: string | null;
  gateway: PaymentGateway | null;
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
  const connection = await createMySqlConnection();
  if (!connection) {
    return false;
  }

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

    const bookingId = (insertBookingResult as { insertId: number }).insertId;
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
}

async function fetchBookingsFromMySql(): Promise<BookingRecord[]> {
  const connection = await createMySqlConnection();
  if (!connection) {
    return [];
  }

  try {
    const [rows] = await connection.execute(
      `SELECT
        b.booking_reference, b.unit_id, b.guest_full_name, b.guest_email,
        b.guest_phone, b.guest_country, b.special_requests, b.check_in,
        b.check_out, b.nights, b.guests, b.nightly_subtotal_ngn,
        b.cleaning_fee_ngn, b.service_fee_ngn, b.tax_ngn, b.total_amount_ngn,
        b.status, b.created_at,
        pt.payment_reference, pt.gateway
      FROM bookings b
      LEFT JOIN payment_transactions pt ON pt.booking_id = b.id
      ORDER BY b.id DESC
      LIMIT 200`
    );

    if (!Array.isArray(rows)) return [];

    const mapped: BookingRecord[] = [];
    for (const rawRow of rows as MySqlBookingRow[]) {
      const unit = ABMATO_PROPERTIES.find((item) => item.id === rawRow.unit_id);
      if (!unit) continue;

      mapped.push({
        bookingReference: rawRow.booking_reference,
        unit,
        guest: {
          fullName: rawRow.guest_full_name,
          email: rawRow.guest_email,
          phone: rawRow.guest_phone,
          country: rawRow.guest_country || 'Nigeria',
          specialRequests: rawRow.special_requests ?? undefined,
        },
        quote: {
          unitId: unit.id,
          checkIn: String(rawRow.check_in).slice(0, 10),
          checkOut: String(rawRow.check_out).slice(0, 10),
          nights: Number(rawRow.nights),
          guests: Number(rawRow.guests),
          nightlySubtotalNGN: Number(rawRow.nightly_subtotal_ngn),
          cleaningFeeNGN: Number(rawRow.cleaning_fee_ngn),
          serviceFeeNGN: Number(rawRow.service_fee_ngn),
          taxNGN: Number(rawRow.tax_ngn),
          totalAmountNGN: Number(rawRow.total_amount_ngn),
        },
        gateway: 'Flutterwave',
        paymentReference:
          rawRow.payment_reference || `FLW-${rawRow.booking_reference}`,
        status: rawRow.status,
        createdAt:
          rawRow.created_at instanceof Date
            ? rawRow.created_at.toISOString()
            : String(rawRow.created_at),
      });
    }

    return mapped;
  } catch {
    return [];
  } finally {
    await connection.end();
  }
}

async function getMergedBookings(): Promise<BookingRecord[]> {
  const dbBookings = await fetchBookingsFromMySql();
  const byRef = new Map<string, BookingRecord>();

  for (const b of confirmedBookings) {
    byRef.set(b.bookingReference.toUpperCase(), b);
  }
  for (const b of dbBookings) {
    byRef.set(b.bookingReference.toUpperCase(), b);
  }

  return Array.from(byRef.values()).sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt)
  );
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const reference = searchParams.get('reference')?.trim();
  const email = searchParams.get('email')?.trim();
  const allBookings = await getMergedBookings();

  if (reference) {
    const refLower = reference.toLowerCase();
    const match = allBookings.find(
      (b) =>
        b.bookingReference.toLowerCase() === refLower ||
        b.paymentReference.toLowerCase() === refLower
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
    const matches = allBookings.filter(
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
      count: allBookings.length,
      bookings: allBookings,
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
    const gateway: PaymentGateway =
      body.gateway && VALID_GATEWAYS.includes(body.gateway)
        ? body.gateway
        : 'Flutterwave';
    const rawCurrency = body.displayCurrency ?? body.currency;
    const displayCurrency: CurrencyCode =
      rawCurrency && VALID_CURRENCIES.includes(rawCurrency)
        ? rawCurrency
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
    const paymentReference =
      body.paymentReference?.trim() ||
      `${gateway.toUpperCase()}-TX-${randomSuffix}`;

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

    const existingIdx = confirmedBookings.findIndex(
      (b) =>
        b.bookingReference.toUpperCase() === bookingReference.toUpperCase() ||
        b.paymentReference.toLowerCase() === paymentReference.toLowerCase()
    );
    if (existingIdx >= 0) {
      confirmedBookings[existingIdx] = record;
    } else {
      confirmedBookings.unshift(record);
    }

    recordPaymentLog({
      id: `PAYLOG-${crypto.randomUUID()}`,
      paymentReference,
      bookingReference,
      source: body.bookingSource ?? 'INITIAL_BOOKING',
      gateway: 'Flutterwave',
      channel: 'Hosted Checkout',
      amountNGN: Math.round(quote.totalAmountNGN),
      currency: displayCurrency,
      status: 'SUCCESS',
      guestName: fullName,
      guestEmail: email,
      location: baseUnit.location,
      recordedAt: now.toISOString(),
    });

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