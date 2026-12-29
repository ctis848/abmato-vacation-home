'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Navbar from '@/components/Navbar';
import PropertyCard from '@/components/PropertyCard';
import PropertyDetailModal from '@/components/PropertyDetailModal';
import BookingModal from '@/components/BookingModal';
import { ABMATO_LOCATIONS, ABMATO_PROPERTIES } from '@/data/properties';
import { formatMoneyFromNGN } from '@/lib/pricing';
import {
  BlockedDateRange,
  BookingRecord,
  CurrencyCode,
  HospitalityServiceRequest,
  LocationName,
  MenuChartItem,
  MenuPaymentMode,
  PropertyCategory,
  PropertyUnit,
  ServiceDepartment,
} from '@/types/booking';

type DisplayCategory = PropertyCategory | '2-Bed Apartment';
type CategoryFilter = 'All' | 'Single Room' | DisplayCategory;

type CatalogUnitWithOccupancy = PropertyUnit & {
  activeBookingCount?: number;
  isCurrentlyOccupied?: boolean;
};

interface BranchOption {
  id: string;
  code: string;
  name: string;
  cityLabel: string;
  address?: string;
  emails: string[];
  website?: string;
}

const LAGOS_FULL_ADDRESS =
  '17, Imamshidul Azazi Street, Paseo Estate, Adura Bus-Stop, Lagos, Nigeria.';

const ABUJA_FULL_ADDRESS =
  'Plot A295, LLala Comfort Crescent, Kuchako Layout, Cadastral Zone L15, along Pegi Road, Kuje Area Council, Abuja.';

const BRANCH_CONTACTS: Record<
  string,
  { address?: string; emails: string[] }
> = {
  Lagos: {
    address: LAGOS_FULL_ADDRESS,
    emails: [
      'abmatovacationhomelagos@gmail.com',
      'abmatolorde1@yahoo.com',
    ],
  },
  Abuja: {
    address: ABUJA_FULL_ADDRESS,
    emails: ['abmatovacationhomeabuja@gmail.com'],
  },
  Ogbomoso: {
    emails: ['abmatovacationhomeogbomoso@gmail.com'],
  },
};

const ABUJA_AMENITIES = [
  'Quiet Home away from Home',
  'Power backup',
  'Parking',
  'Security',
];

const ABUJA_PERFECT_FOR = [
  'Business travellers and professionals',
  'Couples and solo travellers',
  'Weekend visitors',
  'Guests attending events in Abuja',
  'Short-term and extended stays',
];

const CATEGORIES: CategoryFilter[] = [
  'All',
  'Single Room',
  'Hotel Suite',
  'Vacation Villa',
  '2-Bed Apartment',
  'Beachfront Residence',
];

const MENU_DEPARTMENTS: Array<'All' | ServiceDepartment> = [
  'All',
  'Kitchen',
  'Bar',
  'Room Service',
];

const PENDING_CHECKOUT_STORAGE_KEY = 'abmato_pending_checkout';
const CONFIRMED_BOOKINGS_STORAGE_KEY = 'abmato_confirmed_bookings';
const DEFAULT_TENANT_SLUG = 'abmato';

const BLOCKING_BOOKING_STATUSES = new Set([
  'CONFIRMED',
  'CHECKED_IN',
  'PENDING_HOLD',
  'PENDING_PAYMENT',
]);

const SINGLE_ROOM_CODES = new Set(['ABM-OGB-03', 'ABM-OGB-07', 'ABM-OGB-08']);

interface PendingCheckoutMeta {
  unitId?: string;
  bookingReference?: string;
  paymentReference?: string;
  checkIn?: string;
  checkOut?: string;
  guests?: number;
  currency?: CurrencyCode;
  guest?: {
    fullName?: string;
    email?: string;
  };
  quote?: {
    totalAmountNGN?: number;
  };
}

interface CallbackBannerState {
  tone: 'info' | 'success' | 'warning';
  title: string;
  detail: string;
  txRef?: string;
  transactionId?: string;
  bookingReference?: string;
}

function offsetDateIso(daysFromNow: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysFromNow);
  return d.toISOString().slice(0, 10);
}

function parseDayUtc(dateStr: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr.trim());
  if (match) {
    return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  }
  const parsed = new Date(dateStr).getTime();
  return Number.isNaN(parsed) ? Number.NaN : parsed;
}

function extractBlockedBounds(range: BlockedDateRange): {
  from?: string;
  to?: string;
} {
  const rec = range as unknown as Record<string, unknown>;
  const from =
    typeof rec.checkIn === 'string'
      ? rec.checkIn
      : typeof rec.start === 'string'
      ? rec.start
      : undefined;
  const to =
    typeof rec.checkOut === 'string'
      ? rec.checkOut
      : typeof rec.end === 'string'
      ? rec.end
      : undefined;
  return { from, to };
}

function rangesOverlap(
  aStartStr: string,
  aEndStr: string,
  bStartStr: string,
  bEndStr: string
): boolean {
  const aStart = parseDayUtc(aStartStr);
  const aEnd = parseDayUtc(aEndStr);
  const bStart = parseDayUtc(bStartStr);
  const bEnd = parseDayUtc(bEndStr);
  if (
    Number.isNaN(aStart) ||
    Number.isNaN(aEnd) ||
    Number.isNaN(bStart) ||
    Number.isNaN(bEnd)
  ) {
    return false;
  }
  return aStart < bEnd && aEnd > bStart;
}

function normalizeCategoryLabel(
  category: PropertyCategory | string
): DisplayCategory {
  if (category === 'Penthouse Apartment' || category === 'Vacation Apartment') {
    return '2-Bed Apartment';
  }
  return category as DisplayCategory;
}

function isAbmatoUnit(unit: PropertyUnit): boolean {
  const meta = `${unit.id ?? ''} ${unit.propertyId ?? ''} ${unit.apartmentName ?? ''} ${unit.name ?? ''} ${unit.unitCode ?? ''}`.toLowerCase();
  return meta.includes('abmato') || meta.startsWith('abm-');
}

function normalizeCatalogUnit(
  unit: CatalogUnitWithOccupancy
): CatalogUnitWithOccupancy {
  let nextName = (unit.name ?? '').replace(/\bMinna\b/gi, 'Niger');
  const nextApartmentName = (unit.apartmentName ?? '').replace(
    /\bMinna\b/gi,
    'Niger'
  );
  let nextDescription = (unit.description ?? '').replace(
    /\bMinna\b/gi,
    'Niger'
  );

  const normalizedCategory = normalizeCategoryLabel(unit.category);
  const amenities = Array.isArray(unit.amenities) ? [...unit.amenities] : [];

  if (unit.location === 'Abuja') {
    const isAbujaApartment =
      normalizedCategory === '2-Bed Apartment' ||
      /apartment/i.test(nextName) ||
      /lagos|port\s*harcourt|gombe|niger|minna/i.test(nextName);

    if (isAbujaApartment) {
      nextName = nextName.replace(
        /Abmato Abuja\s*[–-]\s*(Lagos|Port\s*Harcourt|Gombe|Niger)\s*Apartment/i,
        (_, city: string) =>
          `Abmato Abuja (Kuje) — 2-Bed Apartment: ${city.trim()} Apartment`
      );
      for (const item of ABUJA_AMENITIES) {
        if (!amenities.some((a) => a.toLowerCase() === item.toLowerCase())) {
          amenities.push(item);
        }
      }
      if (!nextDescription.includes(ABUJA_FULL_ADDRESS)) {
        nextDescription = `${nextDescription} Address: ${ABUJA_FULL_ADDRESS}`.trim();
      }
    }
  }

  const label = `${nextName} ${nextApartmentName} ${unit.location}`.toLowerCase();
  const isAbmatoLagosCanadaOrAmerican =
    isAbmatoUnit(unit) &&
    label.includes('lagos') &&
    (label.includes('canada') || label.includes('american'));

  if (
    isAbmatoLagosCanadaOrAmerican &&
    !amenities.some((a) => a.toLowerCase().includes('ps5'))
  ) {
    amenities.push('PS5');
  }

  return {
    ...unit,
    name: nextName,
    apartmentName: nextApartmentName,
    description: nextDescription,
    category: normalizedCategory as PropertyCategory,
    amenities,
  };
}

function bookingMatchesUnit(b: BookingRecord, unit: PropertyUnit): boolean {
  const bUnitId = String(b.unit?.id ?? '').trim().toLowerCase();
  const uId = String(unit.id ?? '').trim().toLowerCase();
  if (bUnitId && uId && bUnitId === uId) return true;

  const bCode = String(b.unit?.unitCode ?? '').trim().toUpperCase();
  const uCode = String(unit.unitCode ?? '').trim().toUpperCase();
  if (bCode && uCode && bCode === uCode) return true;

  const bName = String(b.unit?.name ?? '').trim().toLowerCase();
  const uName = String(unit.name ?? '').trim().toLowerCase();
  if (bName && uName && bName === uName && b.unit?.location === unit.location) {
    return true;
  }
  return false;
}

function findBlockingBooking(
  unit: PropertyUnit,
  checkIn: string,
  checkOut: string,
  bookings: BookingRecord[]
): BookingRecord | null {
  const hasRange =
    Boolean(checkIn && checkOut) &&
    !Number.isNaN(parseDayUtc(checkIn)) &&
    !Number.isNaN(parseDayUtc(checkOut)) &&
    parseDayUtc(checkOut) > parseDayUtc(checkIn);

  for (const b of bookings) {
    const statusUpper = String(b.status).toUpperCase();
    if (!BLOCKING_BOOKING_STATUSES.has(statusUpper)) {
      continue;
    }
    if (!bookingMatchesUnit(b, unit)) continue;

    if (!hasRange) {
      if (statusUpper === 'CHECKED_IN' || statusUpper === 'CONFIRMED') {
        return b;
      }
      continue;
    }

    const bCheckIn = String(b.quote?.checkIn ?? '').slice(0, 10);
    const bCheckOut = String(b.quote?.checkOut ?? '').slice(0, 10);
    if (bCheckIn && bCheckOut && rangesOverlap(checkIn, checkOut, bCheckIn, bCheckOut)) {
      return b;
    }
  }
  return null;
}

function isUnitAvailable(
  unit: CatalogUnitWithOccupancy,
  checkIn: string,
  checkOut: string,
  bookings: BookingRecord[]
): boolean {
  if (unit.isCurrentlyOccupied) {
    return false;
  }

  const hasRange =
    Boolean(checkIn && checkOut) &&
    !Number.isNaN(parseDayUtc(checkIn)) &&
    !Number.isNaN(parseDayUtc(checkOut)) &&
    parseDayUtc(checkOut) > parseDayUtc(checkIn);

  if (hasRange) {
    const blockedByCatalog = (unit.blockedDateRanges ?? []).some((range) => {
      const { from, to } = extractBlockedBounds(range);
      if (!from || !to) return false;
      return rangesOverlap(checkIn, checkOut, from, to);
    });
    if (blockedByCatalog) return false;
  }

  return findBlockingBooking(unit, checkIn, checkOut, bookings) === null;
}

function isSingleRoomUnit(unit: PropertyUnit): boolean {
  const code = unit.unitCode.trim().toUpperCase();
  if (SINGLE_ROOM_CODES.has(code)) return true;
  return unit.name.toLowerCase().includes('single room');
}

function normalizeRoomToken(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
}

function readSessionConfirmedBookings(): BookingRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.sessionStorage.getItem(CONFIRMED_BOOKINGS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as BookingRecord[]) : [];
  } catch {
    return [];
  }
}

function writeSessionConfirmedBookings(records: BookingRecord[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(
      CONFIRMED_BOOKINGS_STORAGE_KEY,
      JSON.stringify(records.slice(0, 100))
    );
  } catch {
    // Ignore storage errors
  }
}

function mergeBookingsByReference(
  authoritative: BookingRecord[],
  fallback: BookingRecord[]
): BookingRecord[] {
  const map = new Map<string, BookingRecord>();
  for (const b of fallback) {
    map.set(b.bookingReference.toUpperCase(), b);
  }
  for (const b of authoritative) {
    map.set(b.bookingReference.toUpperCase(), b);
  }
  return Array.from(map.values()).sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt)
  );
}

function bookingStatusBadgeClass(status: string): string {
  switch (status) {
    case 'CONFIRMED':
      return 'bg-emerald-100 text-emerald-800';
    case 'CHECKED_IN':
      return 'bg-sky-100 text-sky-800';
    case 'COMPLETED':
      return 'bg-stone-200 text-stone-800';
    case 'PENDING_HOLD':
    case 'PENDING_PAYMENT':
      return 'bg-amber-100 text-amber-900';
    case 'CANCELLED':
      return 'bg-rose-100 text-rose-800';
    default:
      return 'bg-stone-100 text-stone-700';
  }
}

export default function HomePage() {
  const [currency, setCurrency] = useState<CurrencyCode>('NGN');
  const [branches, setBranches] = useState<BranchOption[]>(
    ABMATO_LOCATIONS.map((loc) => {
      const contact = BRANCH_CONTACTS[loc.name];
      return {
        id: loc.id,
        code: loc.id.slice(0, 3).toUpperCase(),
        name: loc.name,
        cityLabel: loc.cityLabel,
        address: contact?.address,
        emails: contact?.emails ?? [],
        website: loc.website,
      };
    })
  );
  const [catalog, setCatalog] = useState<CatalogUnitWithOccupancy[]>(() =>
    ABMATO_PROPERTIES.map(normalizeCatalogUnit)
  );
  const [selectedLocation, setSelectedLocation] = useState<
    'All' | LocationName
  >('All');
  const [selectedCategory, setSelectedCategory] =
    useState<CategoryFilter>('All');
  const [checkIn, setCheckIn] = useState<string>('');
  const [checkOut, setCheckOut] = useState<string>('');
  const [guests, setGuests] = useState<number>(1);
  const [ignoreGuestCap, setIgnoreGuestCap] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [copyrightYear, setCopyrightYear] = useState<number>(2026);

  const [availabilityAlert, setAvailabilityAlert] = useState<string | null>(
    null
  );
  const [checkInActionRef, setCheckInActionRef] = useState<string | null>(null);
  const [checkInNotice, setCheckInNotice] = useState<string | null>(null);
  const [checkInError, setCheckInError] = useState<string | null>(null);
  const [callbackBanner, setCallbackBanner] =
    useState<CallbackBannerState | null>(null);
  const [isVerifyingCallback, setIsVerifyingCallback] =
    useState<boolean>(false);

  const [lookupQuery, setLookupQuery] = useState<string>('');
  const [lookupEmail, setLookupEmail] = useState<string>('');
  const [lookupLoading, setLookupLoading] = useState<boolean>(false);
  const [lookupMessage, setLookupMessage] = useState<string | null>(null);

  const [menuItems, setMenuItems] = useState<MenuChartItem[]>([]);
  const [menuDeptFilter, setMenuDeptFilter] = useState<'All' | ServiceDepartment>(
    'All'
  );
  const [selectedMenuIds, setSelectedMenuIds] = useState<string[]>([]);
  const [serviceLocation, setServiceLocation] = useState<LocationName>('Abuja');
  const [serviceDepartment, setServiceDepartment] =
    useState<ServiceDepartment>('Kitchen');
  const [referenceRoomNumber, setReferenceRoomNumber] = useState<string>('');
  const [serviceGuestName, setServiceGuestName] = useState<string>('');
  const [bookingReference, setBookingReference] = useState<string>('');
  const [paymentMode, setPaymentMode] =
    useState<MenuPaymentMode>('BILL_TO_ROOM');
  const [paymentReference, setPaymentReference] = useState<string>('');
  const [serviceNotes, setServiceNotes] = useState<string>('');
  const [serviceSubmitting, setServiceSubmitting] = useState<boolean>(false);
  const [submittedServiceTicket, setSubmittedServiceTicket] =
    useState<HospitalityServiceRequest | null>(null);
  const [serviceError, setServiceError] = useState<string | null>(null);
  const lastAutoFilledRefKey = useRef<string>('');
  const callbackHandledRef = useRef<boolean>(false);

  const [detailUnit, setDetailUnit] = useState<PropertyUnit | null>(null);
  const [bookingUnit, setBookingUnit] = useState<PropertyUnit | null>(null);
  const [bookings, setBookings] = useState<BookingRecord[]>([]);
  const [bookingsModalOpen, setBookingsModalOpen] = useState<boolean>(false);

  const resetToHomeState = useCallback(() => {
    setDetailUnit(null);
    setBookingUnit(null);
    setBookingsModalOpen(false);
    setAvailabilityAlert(null);
    setSelectedLocation('All');
    setSelectedCategory('All');
    setSearchQuery('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const syncCatalog = useCallback(async () => {
    try {
      const propRes = await fetch('/api/properties', {
        cache: 'no-store',
        headers: { 'x-tenant-slug': DEFAULT_TENANT_SLUG },
      });
      if (propRes.ok) {
        const propData = await propRes.json();
        if (Array.isArray(propData.units) && propData.units.length > 0) {
          setCatalog(
            (propData.units as CatalogUnitWithOccupancy[]).map(
              normalizeCatalogUnit
            )
          );
        }
      }
    } catch {
      // Fallback to existing catalog
    }
  }, []);

  useEffect(() => {
    let active = true;

    async function syncLiveCatalogMenuAndFx() {
      try {
        const [propRes, menuRes, fxRes, branchRes] = await Promise.all([
          fetch('/api/properties', {
            cache: 'no-store',
            headers: { 'x-tenant-slug': DEFAULT_TENANT_SLUG },
          }),
          fetch('/api/menu-chart', { cache: 'no-store' }),
          fetch('/api/currencies', { cache: 'no-store' }),
          fetch('/api/branches', {
            cache: 'no-store',
            headers: { 'x-tenant-slug': DEFAULT_TENANT_SLUG },
          }),
        ]);
        if (!active) return;

        const now = new Date();
        setCopyrightYear(now.getFullYear());
        setCheckIn((prev) => prev || offsetDateIso(2));
        setCheckOut((prev) => prev || offsetDateIso(5));

        if (propRes.ok) {
          const propData = await propRes.json();
          if (Array.isArray(propData.units) && propData.units.length > 0) {
            setCatalog(
              (propData.units as CatalogUnitWithOccupancy[]).map(
                normalizeCatalogUnit
              )
            );
          }
        }

        if (menuRes.ok) {
          const menuData = await menuRes.json();
          if (Array.isArray(menuData.items)) {
            setMenuItems(menuData.items as MenuChartItem[]);
          }
        }

        if (fxRes.ok) {
          await fxRes.json().catch(() => null);
        }

        if (branchRes.ok) {
          const branchData = await branchRes.json().catch(() => null);
          if (Array.isArray(branchData?.branches) && branchData.branches.length > 0) {
            const mapped: BranchOption[] = branchData.branches.map(
              (b: Record<string, unknown>) => {
                const name = String(b.name ?? '');
                const staticMeta = ABMATO_LOCATIONS.find(
                  (loc) => loc.id.toLowerCase() === name.toLowerCase()
                );
                const contact = BRANCH_CONTACTS[name];
                return {
                  id: String(b.id ?? name),
                  code: String(b.code ?? name.slice(0, 3).toUpperCase()),
                  name,
                  cityLabel: String(b.cityLabel ?? staticMeta?.cityLabel ?? name),
                  address: contact?.address,
                  emails: contact?.emails ?? [],
                  website: staticMeta?.website ?? 'www.abmatos.com',
                };
              }
            );
            setBranches(mapped);
            setServiceLocation((prev) =>
              mapped.some((m) => m.name === prev)
                ? prev
                : (mapped[0]?.name as LocationName) || 'Abuja'
            );
          }
        }
      } catch {
        // Fallback to initial catalog state
      }
    }

    void syncLiveCatalogMenuAndFx();
    return () => {
      active = false;
    };
  }, []);

  const refreshBookings = useCallback(async () => {
    const sessionBookings = readSessionConfirmedBookings();
    try {
      const res = await fetch('/api/bookings', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        const serverBookings = Array.isArray(data.bookings)
          ? (data.bookings as BookingRecord[])
          : [];
        const merged = mergeBookingsByReference(serverBookings, sessionBookings);
        setBookings(merged);
        writeSessionConfirmedBookings(merged);
        return merged;
      }
    } catch {
      // Ignore network error on background refresh
    }
    if (sessionBookings.length > 0) {
      setBookings((prev) => mergeBookingsByReference(prev, sessionBookings));
    }
    return sessionBookings;
  }, []);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) {
        void refreshBookings();
      }
    });
    return () => {
      active = false;
    };
  }, [refreshBookings]);

  const runServerVerification = useCallback(
    async (params: {
      txRef?: string;
      transactionId?: string;
      bookingReference?: string;
      amountNGN?: number;
      guestName?: string;
      guestEmail?: string;
      location?: string;
    }) => {
      const paymentReference =
        params.txRef?.trim() || params.bookingReference?.trim() || '';
      if (!paymentReference && !params.transactionId?.trim()) return;

      setIsVerifyingCallback(true);
      setCallbackBanner({
        tone: 'info',
        title: 'Verifying Flutterwave Payment…',
        detail: `Confirming reference ${
          paymentReference || params.transactionId
        } with the server ledger.`,
        txRef: params.txRef,
        transactionId: params.transactionId,
        bookingReference: params.bookingReference,
      });

      try {
        const verifyRes = await fetch('/api/payments/verify', {
          method: 'POST',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            gateway: 'Flutterwave',
            paymentReference: paymentReference || params.transactionId,
            transactionId: params.transactionId || undefined,
            bookingReference: params.bookingReference || undefined,
            amountNGN: params.amountNGN,
            guestName: params.guestName,
            guestEmail: params.guestEmail,
            location: params.location,
            source: 'VERIFY_CALLBACK',
          }),
        });

        const verifyData = await verifyRes.json().catch(() => null);
        const settledRef: string | undefined =
          verifyData?.settlement?.bookingReference ||
          verifyData?.bookingReference ||
          params.bookingReference;

        let merged = await refreshBookings();
        void syncCatalog();

        const lookupTarget = settledRef || params.txRef;
        const emailForLookup = params.guestEmail?.trim() || lookupEmail.trim();
        if (lookupTarget && emailForLookup) {
          try {
            const lookupRes = await fetch(
              `/api/bookings?reference=${encodeURIComponent(
                lookupTarget
              )}&email=${encodeURIComponent(emailForLookup)}`,
              { cache: 'no-store' }
            );
            if (lookupRes.ok) {
              const lookupData = await lookupRes.json().catch(() => null);
              if (lookupData?.booking) {
                const record = lookupData.booking as BookingRecord;
                merged = mergeBookingsByReference([record], merged);
                setBookings(merged);
                writeSessionConfirmedBookings(merged);
              }
            }
          } catch {
            // Keep merged list
          }
        }

        const matched =
          merged.find(
            (b) =>
              (settledRef &&
                b.bookingReference.toUpperCase() === settledRef.toUpperCase()) ||
              (params.txRef &&
                b.paymentReference.toLowerCase() === params.txRef.toLowerCase())
          ) ?? null;

        if (verifyRes.ok && verifyData?.verified) {
          const confirmedRecord: BookingRecord | null = matched
            ? {
                ...matched,
                status:
                  (verifyData?.bookingStatus as BookingRecord['status']) ||
                  (matched.status === 'PENDING_PAYMENT'
                    ? 'CONFIRMED'
                    : matched.status),
              }
            : null;

          if (confirmedRecord) {
            const promoted = mergeBookingsByReference([confirmedRecord], merged);
            setBookings(promoted);
            writeSessionConfirmedBookings(promoted);
          }

          setCallbackBanner({
            tone: 'success',
            title: confirmedRecord
              ? `Reservation Confirmed (${confirmedRecord.bookingReference})`
              : 'Payment Verified & Settled',
            detail: confirmedRecord
              ? `${confirmedRecord.unit.name} is ${confirmedRecord.status}. Open My Bookings to view receipts or check in online.`
              : 'Payment was verified by Flutterwave. Use Lookup by Reference + Email in My Bookings if your hold is still reconciling.',
            txRef: params.txRef,
            transactionId: params.transactionId,
            bookingReference: confirmedRecord?.bookingReference ?? settledRef,
          });
          if (confirmedRecord?.guest.email) {
            setLookupEmail(confirmedRecord.guest.email);
            setLookupQuery(confirmedRecord.bookingReference);
          }
          window.sessionStorage.removeItem(PENDING_CHECKOUT_STORAGE_KEY);
          setBookingsModalOpen(true);
        } else {
          setCallbackBanner({
            tone: 'warning',
            title: 'Payment Received — Reconciling Booking',
            detail:
              verifyData?.error ||
              'Could not immediately match the booking in My Bookings. Click Check Status or search by your booking reference + email.',
            txRef: params.txRef,
            transactionId: params.transactionId,
            bookingReference: settledRef,
          });
          setBookingsModalOpen(true);
        }
      } catch {
        setCallbackBanner({
          tone: 'warning',
          title: 'Verification Delayed',
          detail:
            'Network error while confirming payment. Use Check Status to retry against the server.',
          txRef: params.txRef,
          transactionId: params.transactionId,
          bookingReference: params.bookingReference,
        });
      } finally {
        setIsVerifyingCallback(false);
      }
    },
    [lookupEmail, refreshBookings, syncCatalog]
  );

  useEffect(() => {
    if (typeof window === 'undefined' || callbackHandledRef.current) {
      return;
    }

    const params = new URLSearchParams(window.location.search);
    const paymentFlag = params.get('payment');
    const txRefParam = params.get('tx_ref')?.trim() ?? '';
    const txIdParam = params.get('transaction_id')?.trim() ?? '';
    const statusParam = params.get('status')?.trim().toLowerCase() ?? '';

    if (paymentFlag !== 'flutterwave' && !txRefParam && !txIdParam) {
      return;
    }

    callbackHandledRef.current = true;

    let pending: PendingCheckoutMeta | null = null;
    const rawPending = window.sessionStorage.getItem(
      PENDING_CHECKOUT_STORAGE_KEY
    );
    if (rawPending) {
      try {
        pending = JSON.parse(rawPending) as PendingCheckoutMeta;
      } catch {
        window.sessionStorage.removeItem(PENDING_CHECKOUT_STORAGE_KEY);
      }
    }

    const cleanUrl = new URL(window.location.href);
    cleanUrl.searchParams.delete('payment');
    cleanUrl.searchParams.delete('status');
    cleanUrl.searchParams.delete('tx_ref');
    cleanUrl.searchParams.delete('transaction_id');
    window.history.replaceState({}, '', cleanUrl.toString());

    if (statusParam === 'cancelled' || statusParam === 'failed') {
      window.sessionStorage.removeItem(PENDING_CHECKOUT_STORAGE_KEY);
      queueMicrotask(() => {
        setCallbackBanner({
          tone: 'warning',
          title: 'Payment Not Completed',
          detail:
            'Flutterwave reported that the payment was cancelled or failed. No reservation was locked.',
          txRef: txRefParam || undefined,
          transactionId: txIdParam || undefined,
        });
      });
      return;
    }

    const matchedUnit = pending?.unitId
      ? catalog.find((u) => u.id === pending?.unitId)
      : undefined;

    queueMicrotask(() => {
      if (pending?.checkIn) setCheckIn(pending.checkIn);
      if (pending?.checkOut) setCheckOut(pending.checkOut);
      if (typeof pending?.guests === 'number' && pending.guests > 0) {
        setGuests(pending.guests);
      }
      if (pending?.currency) setCurrency(pending.currency);
      if (pending?.guest?.email) setLookupEmail(pending.guest.email);
      if (pending?.bookingReference) setLookupQuery(pending.bookingReference);

      void runServerVerification({
        txRef: txRefParam || pending?.paymentReference,
        transactionId: txIdParam || undefined,
        bookingReference: pending?.bookingReference,
        amountNGN: pending?.quote?.totalAmountNGN,
        guestName: pending?.guest?.fullName,
        guestEmail: pending?.guest?.email,
        location: matchedUnit?.location,
      });
    });
  }, [catalog, runServerVerification]);

  const handleLookupBookings = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const refQuery = lookupQuery.trim();
    const emailQuery = lookupEmail.trim();
    setLookupMessage(null);

    if (!refQuery && !emailQuery) {
      setLookupLoading(true);
      await refreshBookings();
      setLookupLoading(false);
      return;
    }

    setLookupLoading(true);
    try {
      const endpoint =
        refQuery && emailQuery
          ? `/api/bookings?reference=${encodeURIComponent(
              refQuery
            )}&email=${encodeURIComponent(emailQuery)}`
          : emailQuery
          ? `/api/bookings?email=${encodeURIComponent(emailQuery)}`
          : `/api/bookings?reference=${encodeURIComponent(refQuery)}`;

      const res = await fetch(endpoint, { cache: 'no-store' });
      const data = await res.json().catch(() => null);

      if (res.ok && data?.booking) {
        const record = data.booking as BookingRecord;
        setBookings((prev) => {
          const next = mergeBookingsByReference([record], prev);
          writeSessionConfirmedBookings(next);
          return next;
        });
        setLookupMessage(`Found reservation ${record.bookingReference}.`);
      } else if (res.ok && Array.isArray(data?.bookings)) {
        const records = data.bookings as BookingRecord[];
        setBookings((prev) => {
          const next = mergeBookingsByReference(records, prev);
          writeSessionConfirmedBookings(next);
          return next;
        });
        setLookupMessage(
          records.length > 0
            ? `Found ${records.length} reservation(s) for ${emailQuery}.`
            : `No reservations found for ${emailQuery}.`
        );
      } else {
        setLookupMessage(
          data?.error ||
            'Provide both booking reference and guest email to look up a single booking.'
        );
      }
    } catch {
      setLookupMessage('Unable to look up reservation right now.');
    } finally {
      setLookupLoading(false);
    }
  };

  const matchedGuestBooking = useMemo<BookingRecord | null>(() => {
    const rawQuery = referenceRoomNumber.trim();
    const rawRef = bookingReference.trim().toUpperCase();
    if (!rawQuery && !rawRef) return null;

    const normQuery = normalizeRoomToken(rawQuery);
    const activeBookings = bookings.filter(
      (b) => b.status !== 'CANCELLED' && b.status !== 'COMPLETED'
    );
    const pool = activeBookings.length > 0 ? activeBookings : bookings;

    const scoreBooking = (b: BookingRecord): number => {
      let score = 0;
      if (rawRef && b.bookingReference.toUpperCase() === rawRef) {
        score += 100;
      }
      if (b.unit.location === serviceLocation) {
        score += 10;
      }
      if (b.status === 'CHECKED_IN') {
        score += 25;
      } else if (b.status === 'CONFIRMED') {
        score += 15;
      }

      if (!normQuery) return score;

      const unitCodeNorm = normalizeRoomToken(b.unit.unitCode);
      const unitNameNorm = normalizeRoomToken(b.unit.name);
      const unitIdNorm = normalizeRoomToken(b.unit.id);
      const refNorm = normalizeRoomToken(b.bookingReference);
      const trailingRoomMatch = b.unit.name.match(/(\d+)\s*$/);
      const trailingNum = trailingRoomMatch ? trailingRoomMatch[1] : '';

      if (refNorm === normQuery) score += 90;
      if (unitCodeNorm === normQuery || unitCodeNorm.endsWith(normQuery)) {
        score += 70;
      }
      if (trailingNum && normQuery === trailingNum) {
        score += 65;
      }
      if (
        unitNameNorm.includes(normQuery) ||
        unitIdNorm.includes(normQuery) ||
        unitCodeNorm.includes(normQuery)
      ) {
        score += 45;
      }
      return score;
    };

    let best: BookingRecord | null = null;
    let bestScore = 0;
    for (const b of pool) {
      const s = scoreBooking(b);
      if (s > bestScore) {
        bestScore = s;
        best = b;
      }
    }

    return bestScore >= 45 ? best : null;
  }, [bookings, referenceRoomNumber, bookingReference, serviceLocation]);

  useEffect(() => {
    if (!matchedGuestBooking) return;
    const key = `${serviceLocation}:${referenceRoomNumber.trim().toLowerCase()}:${matchedGuestBooking.bookingReference}`;
    if (lastAutoFilledRefKey.current === key) return;
    lastAutoFilledRefKey.current = key;

    queueMicrotask(() => {
      setServiceGuestName(matchedGuestBooking.guest.fullName);
      setBookingReference(matchedGuestBooking.bookingReference);
    });
  }, [matchedGuestBooking, referenceRoomNumber, serviceLocation]);

  const availableMenuItems = useMemo(() => {
    return menuItems.filter((item) => {
      if (!item.isAvailable) return false;
      if (menuDeptFilter !== 'All' && item.department !== menuDeptFilter) {
        return false;
      }
      return true;
    });
  }, [menuItems, menuDeptFilter]);

  const chosenMenuObjects = useMemo(() => {
    return menuItems.filter((m) => selectedMenuIds.includes(m.id));
  }, [menuItems, selectedMenuIds]);

  const menuOrderTotalNGN = useMemo(() => {
    return chosenMenuObjects.reduce(
      (sum, item) => sum + (Number(item.priceNGN) || 0),
      0
    );
  }, [chosenMenuObjects]);

  const toggleMenuSelection = (item: MenuChartItem) => {
    setSelectedMenuIds((prev) => {
      const exists = prev.includes(item.id);
      return exists ? prev.filter((id) => id !== item.id) : [...prev, item.id];
    });
    setServiceDepartment(item.department);
  };

  const handleSubmitServiceRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setServiceError(null);
    setSubmittedServiceTicket(null);

    const cleanRoomRef = referenceRoomNumber.trim();
    if (!cleanRoomRef) {
      setServiceError(
        'Please indicate your reference room or apartment number where the request is coming from.'
      );
      return;
    }

    if (!serviceGuestName.trim()) {
      setServiceError('Please enter your name for the order.');
      return;
    }

    const summary =
      chosenMenuObjects.length > 0
        ? chosenMenuObjects.map((i) => i.name).join(', ')
        : serviceNotes.trim() || `${serviceDepartment} Request`;

    const primaryDept: ServiceDepartment =
      chosenMenuObjects[0]?.department ?? serviceDepartment;

    const idempotencyKey = `srv-${serviceLocation.toLowerCase()}-${normalizeRoomToken(
      cleanRoomRef
    )}-${Date.now()}`;

    setServiceSubmitting(true);
    try {
      const res = await fetch('/api/service-requests', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKey,
        },
        body: JSON.stringify({
          location: serviceLocation,
          roomOrApartment: matchedGuestBooking
            ? `${matchedGuestBooking.unit.name} (${cleanRoomRef})`
            : cleanRoomRef,
          bookingReference:
            bookingReference.trim() ||
            matchedGuestBooking?.bookingReference ||
            undefined,
          guestName: serviceGuestName.trim(),
          department: primaryDept,
          itemsSummary: summary,
          estimatedTotalNGN: menuOrderTotalNGN,
          paymentMode,
          paymentReference:
            paymentMode === 'PAID_UPFRONT'
              ? paymentReference.trim() || `PAID-${Date.now()}`
              : undefined,
          notes: serviceNotes.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.request) {
        setServiceError(data.error || 'Could not submit menu request.');
        setServiceSubmitting(false);
        return;
      }

      setSubmittedServiceTicket(data.request as HospitalityServiceRequest);
      setSelectedMenuIds([]);
      setServiceNotes('');
      setServiceSubmitting(false);
    } catch {
      setServiceError('Network error submitting menu request.');
      setServiceSubmitting(false);
    }
  };

  const capacityFilteredProperties = useMemo(() => {
    return catalog.filter((unit) => {
      if (selectedLocation !== 'All' && unit.location !== selectedLocation) {
        return false;
      }
      if (selectedCategory !== 'All') {
        if (selectedCategory === 'Single Room') {
          if (!isSingleRoomUnit(unit)) return false;
        } else if (
          normalizeCategoryLabel(unit.category) !== selectedCategory
        ) {
          return false;
        }
      }
      if (!ignoreGuestCap && guests > unit.maxGuests) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const matches =
          unit.name.toLowerCase().includes(q) ||
          unit.city.toLowerCase().includes(q) ||
          unit.location.toLowerCase().includes(q) ||
          unit.unitCode.toLowerCase().includes(q) ||
          (unit.apartmentName ?? '').toLowerCase().includes(q) ||
          normalizeCategoryLabel(unit.category).toLowerCase().includes(q) ||
          unit.amenities.some((a) => a.toLowerCase().includes(q));
        if (!matches) return false;
      }
      return true;
    });
  }, [
    catalog,
    selectedLocation,
    selectedCategory,
    ignoreGuestCap,
    guests,
    searchQuery,
  ]);

  const filteredProperties = useMemo(() => {
    return capacityFilteredProperties.filter((unit) =>
      isUnitAvailable(unit, checkIn, checkOut, bookings)
    );
  }, [capacityFilteredProperties, checkIn, checkOut, bookings]);

  const activeLocationSpec = useMemo(() => {
    if (selectedLocation === 'All') return null;
    return branches.find((b) => b.name === selectedLocation) ?? null;
  }, [selectedLocation, branches]);

  const branchSummaryText = useMemo(
    () => branches.map((b) => b.name).join(' • '),
    [branches]
  );

  const handleBookingCreated = useCallback(
    (record: BookingRecord) => {
      setBookings((prev) => {
        const merged = mergeBookingsByReference([record], prev);
        writeSessionConfirmedBookings(merged);
        return merged;
      });
      setAvailabilityAlert(null);
      void syncCatalog();
    },
    [syncCatalog]
  );

  const handleGuestOnlineCheckIn = async (booking: BookingRecord) => {
    setCheckInNotice(null);
    setCheckInError(null);
    setCheckInActionRef(booking.bookingReference);

    try {
      const res = await fetch(
        `/api/bookings/${encodeURIComponent(booking.bookingReference)}`,
        {
          method: 'PATCH',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'CHECK_IN',
            status: 'CHECKED_IN',
            checkInSource: 'GUEST_ONLINE',
          }),
        }
      );

      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setCheckInError(
          data?.error ||
            `Could not complete check-in for ${booking.bookingReference} (${res.status}).`
        );
        return;
      }

      const persistedRecord: BookingRecord = data?.booking
        ? (data.booking as BookingRecord)
        : { ...booking, status: 'CHECKED_IN' };

      setBookings((prev) => {
        const updated = mergeBookingsByReference([persistedRecord], prev);
        writeSessionConfirmedBookings(updated);
        return updated;
      });
      void syncCatalog();

      setCheckInNotice(
        data?.alreadyCheckedIn
          ? `${booking.unit.name} (${booking.bookingReference}) is already checked in.`
          : `Checked in online for ${booking.unit.name} (${booking.bookingReference}). This room is now locked against duplicate bookings.`
      );
    } catch {
      setCheckInError(
        `Network error while checking in ${booking.bookingReference}. Please try again.`
      );
    } finally {
      setCheckInActionRef(null);
    }
  };

  const handleProceedToBooking = (unit: PropertyUnit) => {
    setAvailabilityAlert(null);
    const conflict = findBlockingBooking(unit, checkIn, checkOut, bookings);
    if (conflict) {
      setDetailUnit(null);
      setAvailabilityAlert(
        `${unit.name} (${unit.unitCode}) is unavailable from ${conflict.quote.checkIn} to ${conflict.quote.checkOut} — already ${conflict.status}. Please pick different dates or another room.`
      );
      return;
    }
    setDetailUnit(null);
    setBookingUnit(unit);
  };

  return (
    <div
      id="top"
      className="min-h-screen flex flex-col bg-[#f9f8f6] text-stone-900"
    >
      <Navbar
        currency={currency}
        onCurrencyChange={setCurrency}
        bookingCount={bookings.length}
        onOpenBookingsModal={() => {
          setCheckInNotice(null);
          setCheckInError(null);
          setLookupMessage(null);
          void refreshBookings();
          setBookingsModalOpen(true);
        }}
      />

      {callbackBanner && (
        <div
          className={`border-b px-4 py-3 text-sm ${
            callbackBanner.tone === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
              : callbackBanner.tone === 'warning'
              ? 'bg-amber-50 border-amber-300 text-amber-950'
              : 'bg-sky-50 border-sky-200 text-sky-950'
          }`}
        >
          <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-bold">{callbackBanner.title}</p>
              <p className="text-xs opacity-90">{callbackBanner.detail}</p>
            </div>
            <div className="flex items-center gap-2">
              {(callbackBanner.txRef || callbackBanner.transactionId) && (
                <button
                  type="button"
                  disabled={isVerifyingCallback}
                  onClick={() =>
                    void runServerVerification({
                      txRef: callbackBanner.txRef,
                      transactionId: callbackBanner.transactionId,
                      bookingReference: callbackBanner.bookingReference,
                    })
                  }
                  className="bg-[#19191a] text-white text-xs font-semibold px-3 py-1.5 rounded cursor-pointer disabled:opacity-60"
                >
                  {isVerifyingCallback ? 'Checking…' : 'Check Status'}
                </button>
              )}
              <button
                type="button"
                onClick={() => setCallbackBanner(null)}
                className="text-xs font-semibold underline cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          </div>
        </div>
      )}

      <section className="relative bg-[#19191a] text-white overflow-hidden">
        <div
          className="absolute inset-0 bg-cover bg-center opacity-45"
          style={{ backgroundImage: "url('/img/hero/hero-1.jpg')" }}
        />
        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-20 lg:py-28 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-7 space-y-5">
            <p className="text-xs uppercase tracking-[0.25em] text-[#dfa974] font-semibold">
              Abmato Vacation Home &bull; {branchSummaryText}
            </p>
            <h1 className="font-serif text-4xl sm:text-5xl lg:text-6xl font-bold leading-tight">
              Abmato Vacation Home Across Nigeria.
            </h1>
            <p className="text-stone-200 text-base sm:text-lg max-w-2xl leading-relaxed">
              Hospitality across {branchSummaryText} with rooms &amp; 2-bed
              apartments, live Menu Chart ordering with Kitchen &amp; Frontdesk
              alerts, online guest check-in, and instant online payment in NGN,
              USD, EUR, or GBP.
            </p>
            <div className="flex flex-wrap items-center gap-4 pt-2">
              <a
                href="#rooms"
                className="bg-[#dfa974] hover:bg-[#c9925c] text-white text-xs font-semibold uppercase tracking-widest px-6 py-3.5 rounded transition shadow-md"
              >
                Explore Rooms
              </a>
              <button
                type="button"
                onClick={() => {
                  setCheckInNotice(null);
                  setCheckInError(null);
                  setLookupMessage(null);
                  void refreshBookings();
                  setBookingsModalOpen(true);
                }}
                className="border border-white/40 hover:border-[#dfa974] hover:text-[#dfa974] text-white text-xs font-semibold uppercase tracking-widest px-6 py-3.5 rounded transition cursor-pointer"
              >
                Online Check-In
              </button>
              <a
                href="#menu-chart"
                className="border border-white/40 hover:border-[#dfa974] hover:text-[#dfa974] text-white text-xs font-semibold uppercase tracking-widest px-6 py-3.5 rounded transition"
              >
                Menu Chart
              </a>
            </div>
          </div>

          <div className="lg:col-span-5 bg-white text-stone-900 rounded-xl p-6 shadow-2xl border border-stone-100">
            <h2 className="font-serif text-xl font-bold text-stone-900 mb-1">
              Check Room Availability
            </h2>
            <p className="text-xs text-stone-500 mb-4">
              Select a location &amp; dates for live multi-currency pricing
            </p>

            <div className="space-y-3.5 text-sm">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-stone-600 mb-1">
                  Destination Location
                </label>
                <select
                  value={selectedLocation}
                  onChange={(e) =>
                    setSelectedLocation(e.target.value as 'All' | LocationName)
                  }
                  className="w-full border border-stone-300 rounded px-3 py-2 focus:outline-none focus:border-[#dfa974]"
                >
                  <option value="All">
                    All Locations ({branchSummaryText})
                  </option>
                  {branches.map((loc) => (
                    <option key={loc.id} value={loc.name}>
                      {loc.name} ({loc.cityLabel})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-stone-600 mb-1">
                    Check-In
                  </label>
                  <input
                    type="date"
                    value={checkIn}
                    onChange={(e) => setCheckIn(e.target.value)}
                    className="w-full border border-stone-300 rounded px-3 py-2 text-sm focus:outline-none focus:border-[#dfa974]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-stone-600 mb-1">
                    Check-Out
                  </label>
                  <input
                    type="date"
                    value={checkOut}
                    min={checkIn}
                    onChange={(e) => setCheckOut(e.target.value)}
                    className="w-full border border-stone-300 rounded px-3 py-2 text-sm focus:outline-none focus:border-[#dfa974]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-stone-600 mb-1">
                    Guests
                  </label>
                  <select
                    value={guests}
                    onChange={(e) => {
                      const nextGuests = Number(e.target.value);
                      setGuests(nextGuests);
                      if (nextGuests === 1) setIgnoreGuestCap(true);
                    }}
                    className="w-full border border-stone-300 rounded px-3 py-2 focus:outline-none focus:border-[#dfa974]"
                  >
                    {[1, 2, 3, 4, 5, 6].map((n) => (
                      <option key={n} value={n}>
                        {n} {n === 1 ? 'Guest' : 'Guests'}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-stone-600 mb-1">
                    Room / Code
                  </label>
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="e.g. ABM-OGB-03"
                    className="w-full border border-stone-300 rounded px-3 py-2 focus:outline-none focus:border-[#dfa974]"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-stone-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={ignoreGuestCap}
                  onChange={(e) => setIgnoreGuestCap(e.target.checked)}
                  className="accent-[#dfa974]"
                />
                <span>Include Single Rooms even when searching multi-guest</span>
              </label>

              <a
                href="#rooms"
                className="block w-full text-center bg-[#dfa974] hover:bg-[#c9925c] text-white font-semibold uppercase tracking-wider text-xs py-3 rounded transition mt-2"
              >
                Show Matching Rooms ({filteredProperties.length})
              </a>
            </div>
          </div>
        </div>
      </section>

      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 -mt-6 relative z-10 w-full">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {branches.map((loc) => {
            const isSelected = selectedLocation === loc.name;
            return (
              <button
                key={loc.id}
                type="button"
                onClick={() =>
                  setSelectedLocation(
                    isSelected ? 'All' : (loc.name as LocationName)
                  )
                }
                className={`text-left rounded-xl p-4 border transition shadow-sm cursor-pointer ${
                  isSelected
                    ? 'bg-[#19191a] text-white border-[#dfa974]'
                    : 'bg-white text-stone-900 border-stone-200 hover:border-[#dfa974]'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs uppercase tracking-widest text-[#dfa974] font-bold">
                    {loc.name}
                  </span>
                  <span className="text-[11px] font-semibold opacity-80">
                    {isSelected ? 'Filtered (Click to clear)' : 'Filter Location'}
                  </span>
                </div>
                <p className="font-serif text-lg font-bold mt-1">
                  {loc.cityLabel}
                </p>
                {loc.address && (
                  <p className="text-xs opacity-85 mt-1 leading-snug">
                    {loc.address}
                  </p>
                )}
                {loc.emails.length > 0 && (
                  <p className="text-xs opacity-85 mt-1 break-all">
                    {loc.emails.join(' • ')}
                  </p>
                )}
                <p className="text-xs text-[#dfa974] mt-1">
                  {loc.website || 'www.abmatos.com'}
                </p>
              </button>
            );
          })}
        </div>
      </section>

      <section
        id="rooms"
        className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 w-full"
      >
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-6">
          <div>
            <p className="text-xs uppercase tracking-[0.2em] text-[#dfa974] font-bold">
              {activeLocationSpec
                ? `${activeLocationSpec.name} — ${activeLocationSpec.cityLabel}`
                : branchSummaryText}
            </p>
            <h2 className="font-serif text-3xl sm:text-4xl font-bold text-stone-900 mt-1">
              Rooms &amp; 2-Bed Apartments
            </h2>
            {selectedLocation === 'Abuja' && (
              <div className="mt-3 bg-white border border-stone-200 rounded-xl p-4 space-y-2.5 text-sm text-stone-700 max-w-4xl">
                <p className="font-semibold text-stone-900">
                  Abmato Abuja (Kuje) — 2-Bed Apartments (Lagos, Port Harcourt,
                  Gombe &amp; Niger)
                </p>
                <p className="text-xs text-stone-600">
                  <strong>Address:</strong> {ABUJA_FULL_ADDRESS}
                </p>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {ABUJA_PERFECT_FOR.map((item) => (
                    <span
                      key={item}
                      className="text-xs bg-amber-50 border border-amber-200 text-stone-800 px-2.5 py-0.5 rounded-full"
                    >
                      Perfect for: {item}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            {CATEGORIES.map((cat) => {
              const active = selectedCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition cursor-pointer ${
                    active
                      ? 'bg-[#dfa974] text-white shadow-xs'
                      : 'bg-white text-stone-700 border border-stone-200 hover:border-[#dfa974]'
                  }`}
                >
                  {cat}
                </button>
              );
            })}
          </div>
        </div>

        {availabilityAlert && (
          <div className="mb-6 bg-amber-50 border border-amber-300 text-amber-950 rounded-xl p-4 text-sm font-medium flex items-center justify-between gap-3">
            <span>{availabilityAlert}</span>
            <button
              type="button"
              onClick={() => setAvailabilityAlert(null)}
              className="text-amber-800 hover:text-amber-950 text-lg leading-none cursor-pointer"
            >
              &times;
            </button>
          </div>
        )}

        {filteredProperties.length === 0 ? (
          <div className="bg-white border border-stone-200 rounded-xl p-12 text-center space-y-3">
            <p className="font-serif text-xl font-bold text-stone-900">
              No rooms match your current filters
            </p>
            <p className="text-sm text-stone-500">
              Try clearing a filter, adjusting dates, or reducing guest count.
            </p>
            <button
              type="button"
              onClick={resetToHomeState}
              className="bg-[#dfa974] text-white text-xs font-semibold uppercase tracking-wider px-5 py-2.5 rounded cursor-pointer"
            >
              Reset Filters
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-7">
            {filteredProperties.map((unit) => (
              <PropertyCard
                key={unit.id}
                unit={unit}
                currency={currency}
                onSelectUnit={(u) => setDetailUnit(u)}
              />
            ))}
          </div>
        )}
      </section>

      <section
        id="menu-chart"
        className="bg-white border-y border-stone-200 py-14"
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div>
              <p className="text-xs uppercase tracking-[0.2em] text-[#dfa974] font-bold">
                Abmato Menu Chart &bull; Kitchen, Bar &amp; Room Service
              </p>
              <h2 className="font-serif text-3xl sm:text-4xl font-bold text-stone-900 mt-1">
                Available Menu Chart
              </h2>
              <p className="text-sm text-stone-600 mt-1">
                Select menu items below, enter your reference room number where
                the request is coming from, and send directly to Kitchen &amp;
                Frontdesk notification.
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              {MENU_DEPARTMENTS.map((dept) => {
                const active = menuDeptFilter === dept;
                return (
                  <button
                    key={dept}
                    type="button"
                    onClick={() => setMenuDeptFilter(dept)}
                    className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition cursor-pointer ${
                      active
                        ? 'bg-[#19191a] text-white'
                        : 'bg-[#f9f8f6] text-stone-700 border border-stone-200 hover:border-[#dfa974]'
                    }`}
                  >
                    {dept}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {availableMenuItems.map((item) => {
                const checked = selectedMenuIds.includes(item.id);
                return (
                  <label
                    key={item.id}
                    className={`flex items-start justify-between gap-3 border rounded-xl p-4 cursor-pointer transition ${
                      checked
                        ? 'border-[#dfa974] bg-amber-50/70 shadow-xs'
                        : 'border-stone-200 bg-[#f9f8f6] hover:border-[#dfa974]'
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleMenuSelection(item)}
                        className="mt-1 accent-[#dfa974] cursor-pointer"
                      />
                      <div>
                        <span className="inline-block text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-stone-200 text-stone-700 mb-1">
                          {item.department}
                        </span>
                        <p className="font-semibold text-stone-900 text-sm">
                          {item.name}
                        </p>
                        {item.description && (
                          <p className="text-xs text-stone-500 mt-0.5">
                            {item.description}
                          </p>
                        )}
                      </div>
                    </div>
                    <span className="text-sm font-bold text-[#dfa974] shrink-0">
                      {item.priceNGN === 0
                        ? 'Complimentary'
                        : formatMoneyFromNGN(item.priceNGN, currency)}
                    </span>
                  </label>
                );
              })}
            </div>

            <form
              onSubmit={handleSubmitServiceRequest}
              className="lg:col-span-5 bg-[#f9f8f6] border border-stone-200 rounded-xl p-6 space-y-4 shadow-xs"
            >
              <div>
                <p className="text-[11px] uppercase tracking-widest text-[#dfa974] font-bold">
                  Kitchen &amp; Frontdesk Dispatch
                </p>
                <h3 className="font-serif text-xl font-bold text-stone-900">
                  Send Menu Request
                </h3>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-stone-600 mb-1">
                    Branch Location
                  </label>
                  <select
                    value={serviceLocation}
                    onChange={(e) =>
                      setServiceLocation(e.target.value as LocationName)
                    }
                    className="w-full border border-stone-300 bg-white rounded px-3 py-2 text-sm"
                  >
                    {branches.map((l) => (
                      <option key={l.id} value={l.name}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-stone-600 mb-1">
                    Reference Room Number *
                  </label>
                  <input
                    type="text"
                    value={referenceRoomNumber}
                    onChange={(e) => setReferenceRoomNumber(e.target.value)}
                    placeholder="e.g. 101, Room 101, ABM-ABJ-101"
                    className="w-full border border-stone-300 bg-white rounded px-3 py-2 text-sm"
                    required
                  />
                  {matchedGuestBooking && (
                    <p className="text-[11px] font-semibold text-emerald-700 mt-1">
                      Auto-loaded: {matchedGuestBooking.guest.fullName} (
                      {matchedGuestBooking.bookingReference})
                    </p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-stone-600 mb-1">
                    Guest Name *
                  </label>
                  <input
                    type="text"
                    value={serviceGuestName}
                    onChange={(e) => setServiceGuestName(e.target.value)}
                    placeholder="Auto-fills on room match"
                    className="w-full border border-stone-300 bg-white rounded px-3 py-2 text-sm"
                    required
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-stone-600 mb-1">
                    Booking Ref (Optional)
                  </label>
                  <input
                    type="text"
                    value={bookingReference}
                    onChange={(e) => setBookingReference(e.target.value)}
                    placeholder="e.g. ABM-2026-..."
                    className="w-full border border-stone-300 bg-white rounded px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-stone-600 mb-1">
                    Billing / Payment Status
                  </label>
                  <select
                    value={paymentMode}
                    onChange={(e) =>
                      setPaymentMode(e.target.value as MenuPaymentMode)
                    }
                    className="w-full border border-stone-300 bg-white rounded px-3 py-2 text-sm"
                  >
                    <option value="BILL_TO_ROOM">
                      Add to Guest Bill (Pay Later)
                    </option>
                    <option value="PAID_UPFRONT">
                      Paid During Request (Skip Guest Bill)
                    </option>
                  </select>
                </div>

                {paymentMode === 'PAID_UPFRONT' && (
                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">
                      Payment Reference
                    </label>
                    <input
                      type="text"
                      value={paymentReference}
                      onChange={(e) => setPaymentReference(e.target.value)}
                      placeholder="Receipt / Flutterwave ref"
                      className="w-full border border-stone-300 bg-white rounded px-3 py-2 text-sm"
                    />
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-stone-600 mb-1">
                  Selected Items
                </label>
                <p className="text-xs bg-white border border-stone-200 rounded p-2.5 text-stone-800 min-h-[2.5rem]">
                  {chosenMenuObjects.length > 0
                    ? chosenMenuObjects.map((m) => m.name).join(', ')
                    : 'Choose one or more menu items from the list or add custom notes below.'}
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-stone-600 mb-1">
                  Special Notes (Optional)
                </label>
                <input
                  type="text"
                  value={serviceNotes}
                  onChange={(e) => setServiceNotes(e.target.value)}
                  placeholder="Spice level, allergies, delivery note..."
                  className="w-full border border-stone-300 bg-white rounded px-3 py-2 text-sm"
                />
              </div>

              <div className="border-t border-stone-200 pt-3 flex items-center justify-between gap-3">
                <div>
                  <p className="text-[11px] text-stone-500">
                    {paymentMode === 'PAID_UPFRONT'
                      ? 'Paid During Request'
                      : 'Added to Guest Bill'}
                  </p>
                  <p className="text-base font-bold text-[#dfa974]">
                    {menuOrderTotalNGN === 0
                      ? 'Complimentary'
                      : formatMoneyFromNGN(menuOrderTotalNGN, currency)}
                  </p>
                </div>

                <button
                  type="submit"
                  disabled={serviceSubmitting}
                  className="bg-[#dfa974] hover:bg-[#c9925c] disabled:opacity-60 text-white text-xs font-semibold uppercase tracking-wider px-5 py-3 rounded transition cursor-pointer"
                >
                  {serviceSubmitting
                    ? 'Sending...'
                    : 'Send to Kitchen & Frontdesk'}
                </button>
              </div>

              {serviceError && (
                <p className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded p-2.5">
                  {serviceError}
                </p>
              )}

              {submittedServiceTicket && (
                <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 text-xs text-emerald-950 space-y-1">
                  <p className="font-bold">
                    Sent to Kitchen &amp; Frontdesk &bull;{' '}
                    {submittedServiceTicket.requestId}
                  </p>
                  <p>
                    <strong>From:</strong>{' '}
                    {submittedServiceTicket.roomOrApartment} (
                    {submittedServiceTicket.location}) &bull;{' '}
                    <strong>Guest:</strong> {submittedServiceTicket.guestName}
                  </p>
                  <p>
                    <strong>Items:</strong> {submittedServiceTicket.itemsSummary}
                  </p>
                </div>
              )}
            </form>
          </div>
        </div>
      </section>

      <footer
        id="about"
        className="mt-auto bg-[#19191a] text-stone-300 pt-14 pb-8"
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 md:grid-cols-3 gap-8 pb-10 border-b border-stone-800">
          <div>
            <p className="font-serif text-2xl font-bold text-white">
              Abmato<span className="text-[#dfa974]">.</span>
            </p>
            <p className="text-sm text-stone-400 mt-3 leading-relaxed">
              Abmato Vacation Home hospitality platform across {branchSummaryText}.
            </p>
          </div>

          <div>
            <h4 className="text-xs uppercase tracking-widest text-[#dfa974] font-bold mb-3">
              Locations &amp; Contacts
            </h4>
            <ul className="space-y-2.5 text-sm text-stone-300">
              {branches.map((loc) => (
                <li key={loc.id} className="space-y-0.5">
                  <div>
                    <strong>{loc.name}:</strong> {loc.cityLabel}
                    {loc.address ? ` — ${loc.address}` : ''}
                  </div>
                  {loc.emails.length > 0 && (
                    <div className="text-xs text-stone-400 break-all">
                      <strong>Email:</strong> {loc.emails.join(', ')}
                    </div>
                  )}
                </li>
              ))}
              <li>
                <strong>Website:</strong> www.abmatos.com
              </li>
            </ul>
          </div>

          <div>
            <h4 className="text-xs uppercase tracking-widest text-[#dfa974] font-bold mb-3">
              Multi-Currency &amp; Payments
            </h4>
            <p className="text-sm text-stone-400 leading-relaxed">
              View nightly rates and totals in NGN (₦), USD ($), EUR (€), or
              GBP (£), and complete reservations via Flutterwave.
            </p>
          </div>
        </div>

        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 flex flex-col sm:flex-row items-center justify-between text-xs text-stone-500 gap-2">
          <p>
            &copy; {copyrightYear} Abmato Vacation Home (www.abmatos.com). All
            rights reserved.
          </p>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={resetToHomeState}
              className="text-stone-300 hover:text-[#dfa974] font-semibold transition cursor-pointer"
            >
              Back to Home
            </button>
            <span>{branchSummaryText}</span>
          </div>
        </div>
      </footer>

      {detailUnit && (
        <PropertyDetailModal
          unit={detailUnit}
          currency={currency}
          onClose={() => setDetailUnit(null)}
          onBackHome={resetToHomeState}
          onProceedToBooking={handleProceedToBooking}
        />
      )}

      {bookingUnit && (
        <BookingModal
          key={bookingUnit.id}
          unit={bookingUnit}
          currency={currency}
          initialCheckIn={checkIn}
          initialCheckOut={checkOut}
          initialGuests={guests}
          onClose={() => setBookingUnit(null)}
          onBookingConfirmed={handleBookingCreated}
        />
      )}

      {bookingsModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-2xl w-full max-h-[85vh] overflow-y-auto shadow-2xl border border-stone-200">
            <div className="bg-[#19191a] text-white px-6 py-4 flex items-center justify-between sticky top-0 gap-4">
              <div>
                <h3 className="font-serif text-lg font-bold">
                  Reservations &amp; Online Check-In ({bookings.length})
                </h3>
                <p className="text-xs text-stone-400">
                  Booking references, receipts, and guest self check-in
                </p>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <button
                  type="button"
                  onClick={resetToHomeState}
                  className="text-xs font-semibold uppercase tracking-wider px-3 py-1.5 rounded border border-white/25 hover:border-[#dfa974] hover:text-[#dfa974] transition cursor-pointer"
                >
                  &larr; Back to Home
                </button>
                <button
                  type="button"
                  onClick={() => setBookingsModalOpen(false)}
                  className="text-stone-300 hover:text-white text-2xl leading-none cursor-pointer"
                >
                  &times;
                </button>
              </div>
            </div>

            <div className="p-6 space-y-4">
              <form
                onSubmit={(e) => void handleLookupBookings(e)}
                className="flex flex-wrap gap-2"
              >
                <input
                  type="text"
                  value={lookupQuery}
                  onChange={(e) => setLookupQuery(e.target.value)}
                  placeholder="Booking Ref (ABM-...)"
                  className="flex-1 min-w-[160px] border border-stone-300 rounded px-3 py-2 text-sm"
                />
                <input
                  type="email"
                  value={lookupEmail}
                  onChange={(e) => setLookupEmail(e.target.value)}
                  placeholder="Guest Email"
                  className="flex-1 min-w-[190px] border border-stone-300 rounded px-3 py-2 text-sm"
                />
                <button
                  type="submit"
                  disabled={lookupLoading}
                  className="bg-[#19191a] hover:bg-stone-800 disabled:opacity-60 text-white text-xs font-semibold uppercase tracking-wider px-4 py-2 rounded cursor-pointer"
                >
                  {lookupLoading ? 'Searching…' : 'Lookup'}
                </button>
              </form>

              {lookupMessage && (
                <p className="text-xs text-stone-600 bg-stone-100 rounded px-3 py-2">
                  {lookupMessage}
                </p>
              )}

              {checkInError && (
                <div className="bg-rose-50 border border-rose-200 text-rose-900 rounded-lg p-3 text-xs font-semibold">
                  {checkInError}
                </div>
              )}

              {checkInNotice && (
                <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-lg p-3 text-xs font-semibold">
                  {checkInNotice}
                </div>
              )}

              {bookings.length === 0 ? (
                <p className="text-sm text-stone-500 text-center py-8">
                  No reservations yet. Search by your booking reference and guest
                  email above, or select any room to book.
                </p>
              ) : (
                bookings.map((b) => {
                  const statusUpper = String(b.status).toUpperCase();
                  const canCheckInOnline = statusUpper === 'CONFIRMED';
                  const isCheckingIn =
                    checkInActionRef === b.bookingReference;

                  return (
                    <div
                      key={b.bookingReference}
                      className="border border-stone-200 rounded-lg p-4 bg-[#f9f8f6] space-y-2 text-sm"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono font-bold text-stone-900">
                          {b.bookingReference}
                        </span>
                        <span
                          className={`text-xs font-semibold px-2.5 py-0.5 rounded ${bookingStatusBadgeClass(
                            statusUpper
                          )}`}
                        >
                          {b.status} &bull; {b.gateway}
                        </span>
                      </div>
                      <p className="font-semibold text-stone-800">
                        {b.unit.name} ({b.unit.location} &bull;{' '}
                        {b.unit.unitCode})
                      </p>
                      <p className="text-xs text-stone-600">
                        Guest: {b.guest.fullName} ({b.guest.email}) &bull;{' '}
                        {b.quote.checkIn} to {b.quote.checkOut} (
                        {b.quote.nights} nights)
                      </p>
                      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                        <p className="text-sm font-bold text-[#dfa974]">
                          Total Paid:{' '}
                          {formatMoneyFromNGN(b.quote.totalAmountNGN, currency)}
                        </p>

                        {canCheckInOnline && (
                          <button
                            type="button"
                            disabled={isCheckingIn}
                            onClick={() => void handleGuestOnlineCheckIn(b)}
                            className="bg-sky-700 hover:bg-sky-800 disabled:opacity-60 text-white text-xs font-semibold uppercase tracking-wider px-4 py-2 rounded transition cursor-pointer"
                          >
                            {isCheckingIn
                              ? 'Checking In...'
                              : 'Check In Online'}
                          </button>
                        )}

                        {statusUpper === 'CHECKED_IN' && (
                          <span className="text-xs font-bold text-sky-800 bg-sky-100 px-3 py-1 rounded">
                            Checked In &bull; Room Locked
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}