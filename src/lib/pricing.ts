import {
  BookingQuote,
  CurrencyCode,
  EventHallOriginCity,
  PropertyUnit,
} from '@/types/booking';

const RATES_FROM_NGN: Record<CurrencyCode, number> = {
  NGN: 1,
  USD: 1 / 1600,
  EUR: 1 / 1730,
  GBP: 1 / 2020,
};

const CURRENCY_SYMBOLS: Record<CurrencyCode, string> = {
  NGN: '₦',
  USD: '$',
  EUR: '€',
  GBP: '£',
};

const DISCOUNTED_EVENT_HALL_ORIGINS: ReadonlyArray<EventHallOriginCity> = [
  'Lagos',
  'Port Harcourt',
  'Minna',
  'Gombe',
];

export function getEventHallRentalRateNGN(
  originCity?: EventHallOriginCity
): number {
  if (originCity && DISCOUNTED_EVENT_HALL_ORIGINS.includes(originCity)) {
    return 30000;
  }
  return 45000;
}

export function calculateNights(checkIn: string, checkOut: string): number {
  if (!checkIn || !checkOut) return 0;
  const start = new Date(`${checkIn}T00:00:00Z`);
  const end = new Date(`${checkOut}T00:00:00Z`);
  const diffMs = end.getTime() - start.getTime();
  if (!Number.isFinite(diffMs) || diffMs <= 0) return 0;
  return Math.round(diffMs / (1000 * 60 * 60 * 24));
}

export function isDateRangeAvailable(
  unit: PropertyUnit,
  checkIn: string,
  checkOut: string
): { available: boolean; reason?: string } {
  const nights = calculateNights(checkIn, checkOut);
  if (nights <= 0) {
    return {
      available: false,
      reason: 'Check-out date must be after check-in date.',
    };
  }

  const reqStart = new Date(`${checkIn}T00:00:00Z`).getTime();
  const reqEnd = new Date(`${checkOut}T00:00:00Z`).getTime();

  for (const range of unit.blockedDateRanges) {
    const blkStart = new Date(`${range.checkIn}T00:00:00Z`).getTime();
    const blkEnd = new Date(`${range.checkOut}T00:00:00Z`).getTime();
    if (reqStart < blkEnd && reqEnd > blkStart) {
      return {
        available: false,
        reason: `Unavailable from ${range.checkIn} to ${range.checkOut}.`,
      };
    }
  }

  return { available: true };
}

export function calculateBookingQuote(
  unit: PropertyUnit,
  checkIn: string,
  checkOut: string,
  guests: number,
  options?: {
    eventHallOriginCity?: EventHallOriginCity;
    discountNGN?: number;
  }
): BookingQuote {
  const nights = Math.max(1, calculateNights(checkIn, checkOut));
  const effectiveNightlyRate =
    unit.id === 'abm-abj-hall'
      ? getEventHallRentalRateNGN(options?.eventHallOriginCity)
      : unit.nightlyRateNGN;

  const nightlySubtotalNGN = effectiveNightlyRate * nights;
  const cleaningFeeNGN = unit.cleaningFeeNGN;
  const serviceFeeNGN = Math.round(nightlySubtotalNGN * unit.serviceFeeRate);
  const taxNGN = 0;
  const discountNGN = Math.max(0, Math.round(options?.discountNGN ?? 0));
  const totalAmountNGN = Math.max(
    0,
    nightlySubtotalNGN + cleaningFeeNGN + serviceFeeNGN + taxNGN - discountNGN
  );

  return {
    unitId: unit.id,
    checkIn,
    checkOut,
    nights,
    guests,
    nightlySubtotalNGN,
    cleaningFeeNGN,
    serviceFeeNGN,
    taxNGN,
    totalAmountNGN,
  };
}

export function convertFromNGN(amountNGN: number, currency: CurrencyCode): number {
  const rate = RATES_FROM_NGN[currency] ?? 1;
  return Number((amountNGN * rate).toFixed(2));
}

export function formatMoneyFromNGN(
  amountNGN: number,
  currency: CurrencyCode
): string {
  const symbol = CURRENCY_SYMBOLS[currency] ?? '₦';
  if (currency === 'NGN') {
    return `${symbol}${Math.round(amountNGN).toLocaleString()}`;
  }
  const converted = convertFromNGN(amountNGN, currency);
  return `${symbol}${converted.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}