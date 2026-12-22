'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookingRecord,
  CurrencyCode,
  GuestInfo,
  PaymentGateway,
  PropertyUnit,
} from '@/types/booking';
import {
  calculateBookingQuote,
  formatMoneyFromNGN,
  isDateRangeAvailable,
} from '@/lib/pricing';

export type PickupRideOption =
  | 'NONE'
  | 'AIRPORT_PICKUP'
  | 'ANY_LOCATION_PICKUP';

const DEFAULT_GATEWAY: PaymentGateway = 'Flutterwave';
const DEFAULT_PUBLIC_ORIGIN =
  'https://abmato-web-838665130277.us-east1.run.app';
const PENDING_CHECKOUT_STORAGE_KEY = 'abmato_pending_checkout';
const CONFIRMED_BOOKINGS_STORAGE_KEY = 'abmato_confirmed_bookings';

const PICKUP_RIDE_FEES_NGN: Record<PickupRideOption, number> = {
  NONE: 0,
  AIRPORT_PICKUP: 25000,
  ANY_LOCATION_PICKUP: 15000,
};

const PICKUP_RIDE_LABELS: Record<PickupRideOption, string> = {
  NONE: 'No Pickup Ride Needed',
  AIRPORT_PICKUP: 'Airport Pickup Ride',
  ANY_LOCATION_PICKUP: 'Any Location Pickup Ride (Station / Park / Address)',
};

const LOCATION_PHONES: Record<string, string> = {
  Lagos: '09011883185',
  Ogbomoso: '07041961027, 08160027749',
  Ogbomosho: '07041961027, 08160027749',
};

interface BookingModalProps {
  unit: PropertyUnit | null;
  currency: CurrencyCode;
  initialCheckIn: string;
  initialCheckOut: string;
  initialGuests: number;
  onClose: () => void;
  onBookingConfirmed: (record: BookingRecord) => void;
}

interface ModalDragOffset {
  x: number;
  y: number;
}

interface PendingCheckoutPayload {
  unitId: string;
  bookingReference?: string;
  checkIn: string;
  checkOut: string;
  guests: number;
  guest: GuestInfo;
  quote: BookingRecord['quote'];
  gateway: PaymentGateway;
  paymentReference: string;
  currency: CurrencyCode;
  createdAt: string;
}

const GATEWAYS: Array<{
  id: PaymentGateway;
  label: string;
  subtitle: string;
}> = [
  {
    id: 'Flutterwave',
    label: 'Flutterwave',
    subtitle:
      'Auto-selected • NGN & Global Cards, Bank Transfer, USSD & Mobile Money',
  },
];

function getSafePublicOrigin(): string {
  const envOrigin = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (envOrigin) {
    try {
      const parsed = new URL(
        envOrigin.startsWith('http') ? envOrigin : `https://${envOrigin}`
      );
      const host = parsed.hostname.toLowerCase();
      if (host !== '0.0.0.0' && host !== 'localhost' && host !== '127.0.0.1') {
        return parsed.origin;
      }
    } catch {
      // Ignore malformed env origin
    }
  }

  if (typeof window !== 'undefined') {
    const host = window.location.hostname.toLowerCase();
    const isLocal = host === 'localhost' || host === '127.0.0.1';
    const isInvalid = host === '0.0.0.0' || host === '::' || host === '[::]';
    if (!isInvalid && (!isLocal || window.location.protocol === 'http:')) {
      return window.location.origin;
    }
  }

  return DEFAULT_PUBLIC_ORIGIN;
}

function persistConfirmedBookingToSession(record: BookingRecord) {
  if (typeof window === 'undefined') return;
  try {
    const raw = window.sessionStorage.getItem(CONFIRMED_BOOKINGS_STORAGE_KEY);
    const existing = raw ? (JSON.parse(raw) as BookingRecord[]) : [];
    const filtered = Array.isArray(existing)
      ? existing.filter(
          (item) =>
            item.bookingReference !== record.bookingReference &&
            item.paymentReference !== record.paymentReference
        )
      : [];
    window.sessionStorage.setItem(
      CONFIRMED_BOOKINGS_STORAGE_KEY,
      JSON.stringify([record, ...filtered].slice(0, 50))
    );
  } catch {
    // Ignore storage errors
  }
}

export default function BookingModal({
  unit,
  currency,
  initialCheckIn,
  initialCheckOut,
  initialGuests,
  onClose,
  onBookingConfirmed,
}: BookingModalProps) {
  const [checkIn, setCheckIn] = useState(initialCheckIn);
  const [checkOut, setCheckOut] = useState(initialCheckOut);
  const [guests, setGuests] = useState(initialGuests);
  const [gateway, setGateway] = useState<PaymentGateway>(DEFAULT_GATEWAY);

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [country, setCountry] = useState('Nigeria');
  const [specialRequests, setSpecialRequests] = useState('');

  // Guest Pickup Ride Service State
  const [pickupRide, setPickupRide] = useState<PickupRideOption>('NONE');
  const [pickupPoint, setPickupPoint] = useState('');
  const [pickupArrivalTime, setPickupArrivalTime] = useState('');

  // Draggable Popup State
  const [dragOffset, setDragOffset] = useState<ModalDragOffset>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const dragStartRef = useRef<{
    pointerX: number;
    pointerY: number;
    originX: number;
    originY: number;
  } | null>(null);

  const [formError, setFormError] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [confirmedRecord, setConfirmedRecord] = useState<BookingRecord | null>(
    null
  );

  useEffect(() => {
    if (!unit) return;
    queueMicrotask(() => {
      setGateway(DEFAULT_GATEWAY);
      setFormError(null);
    });
  }, [unit]);

  // Verify and finalize reservation when returning from Flutterwave redirect
  useEffect(() => {
    if (!unit || typeof window === 'undefined') return;

    const params = new URLSearchParams(window.location.search);
    const paymentFlag = params.get('payment');
    const txRefParam = params.get('tx_ref')?.trim() ?? '';
    const txIdParam = params.get('transaction_id')?.trim() ?? '';
    const statusParam = params.get('status')?.trim().toLowerCase() ?? '';

    if (paymentFlag !== 'flutterwave' && !txRefParam && !txIdParam) {
      return;
    }

    const rawPending = window.sessionStorage.getItem(
      PENDING_CHECKOUT_STORAGE_KEY
    );
    if (!rawPending) return;

    let pending: PendingCheckoutPayload | null = null;
    try {
      pending = JSON.parse(rawPending) as PendingCheckoutPayload;
    } catch {
      window.sessionStorage.removeItem(PENDING_CHECKOUT_STORAGE_KEY);
      return;
    }

    if (!pending || pending.unitId !== unit.id) return;

    const resolvedRef = txRefParam || pending.paymentReference;
    if (!resolvedRef) return;

    if (statusParam === 'cancelled' || statusParam === 'failed') {
      window.sessionStorage.removeItem(PENDING_CHECKOUT_STORAGE_KEY);
      queueMicrotask(() => {
        setFormError(
          'Flutterwave payment was not completed. No reservation was locked.'
        );
      });
      return;
    }

    let cancelled = false;
    const activePending = pending;

    const finalizeAfterRedirect = async () => {
      setIsProcessing(true);
      setFormError(null);
      try {
        const verifyRes = await fetch('/api/payments/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            gateway: DEFAULT_GATEWAY,
            paymentReference: resolvedRef,
            bookingReference: activePending.bookingReference,
            transactionId: txIdParam || undefined,
            amountNGN: activePending.quote.totalAmountNGN,
            guestName: activePending.guest.fullName,
            guestEmail: activePending.guest.email,
            location: unit.location,
            source: 'INITIAL_BOOKING',
          }),
        });

        const verifyData = await verifyRes.json().catch(() => null);
        if (cancelled) return;

        if (!verifyRes.ok || !verifyData?.verified) {
          setFormError(
            verifyData?.error ||
              'Flutterwave payment could not be verified yet.'
          );
          setIsProcessing(false);
          return;
        }

        const resolvedBookingRef =
          (typeof verifyData?.settlement?.bookingReference === 'string' &&
            verifyData.settlement.bookingReference) ||
          activePending.bookingReference ||
          `ABM-2026-${Math.floor(
            100000 + (Number(activePending.quote.totalAmountNGN) % 899999)
          )}`;

        let finalRecord: BookingRecord = {
          bookingReference: resolvedBookingRef,
          unit,
          guest: activePending.guest,
          quote: activePending.quote,
          gateway: DEFAULT_GATEWAY,
          paymentReference: resolvedRef,
          status: 'CONFIRMED',
          createdAt: activePending.createdAt || new Date().toISOString(),
        };

        try {
          const lookupRes = await fetch(
            `/api/bookings/${encodeURIComponent(resolvedBookingRef)}`,
            { cache: 'no-store' }
          );
          if (lookupRes.ok) {
            const lookupData = await lookupRes.json().catch(() => null);
            if (lookupData?.booking) {
              finalRecord = lookupData.booking as BookingRecord;
            }
          } else if (!activePending.bookingReference) {
            const bookingRes = await fetch('/api/bookings', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                unitId: unit.id,
                checkIn: activePending.checkIn,
                checkOut: activePending.checkOut,
                guests: activePending.guests,
                guest: activePending.guest,
                gateway: DEFAULT_GATEWAY,
                paymentReference: resolvedRef,
                currency: activePending.currency,
                bookingSource: 'INITIAL_BOOKING',
              }),
            });
            const bookingData = await bookingRes.json().catch(() => null);
            if (bookingRes.ok && bookingData?.booking) {
              finalRecord = bookingData.booking as BookingRecord;
            }
          }
        } catch {
          // Keep verified local confirmation record fallback
        }

        persistConfirmedBookingToSession(finalRecord);
        window.sessionStorage.removeItem(PENDING_CHECKOUT_STORAGE_KEY);
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete('payment');
        cleanUrl.searchParams.delete('status');
        cleanUrl.searchParams.delete('tx_ref');
        cleanUrl.searchParams.delete('transaction_id');
        window.history.replaceState({}, '', cleanUrl.toString());

        if (cancelled) return;
        setIsProcessing(false);
        setConfirmedRecord(finalRecord);
        onBookingConfirmed(finalRecord);
      } catch {
        if (cancelled) return;
        setFormError('Network error while verifying Flutterwave payment.');
        setIsProcessing(false);
      }
    };

    void finalizeAfterRedirect();

    return () => {
      cancelled = true;
    };
  }, [unit, onBookingConfirmed]);

  useEffect(() => {
    if (!isDragging) return;

    const handleWindowPointerMove = (e: PointerEvent) => {
      const start = dragStartRef.current;
      if (!start) return;
      setDragOffset({
        x: start.originX + (e.clientX - start.pointerX),
        y: start.originY + (e.clientY - start.pointerY),
      });
    };

    const handleWindowPointerUp = () => {
      dragStartRef.current = null;
      setIsDragging(false);
    };

    window.addEventListener('pointermove', handleWindowPointerMove);
    window.addEventListener('pointerup', handleWindowPointerUp);
    window.addEventListener('pointercancel', handleWindowPointerUp);

    return () => {
      window.removeEventListener('pointermove', handleWindowPointerMove);
      window.removeEventListener('pointerup', handleWindowPointerUp);
      window.removeEventListener('pointercancel', handleWindowPointerUp);
    };
  }, [isDragging]);

  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.stopPropagation();
    setIsDragging(true);
    dragStartRef.current = {
      pointerX: e.clientX,
      pointerY: e.clientY,
      originX: dragOffset.x,
      originY: dragOffset.y,
    };
  };

  const availability = useMemo(() => {
    if (!unit) return { available: false, reason: 'No unit selected.' };
    if (guests < 1 || guests > unit.maxGuests) {
      return {
        available: false,
        reason: `Guest count must be between 1 and ${unit.maxGuests}.`,
      };
    }
    return isDateRangeAvailable(unit, checkIn, checkOut);
  }, [unit, checkIn, checkOut, guests]);

  const pickupFeeNGN = PICKUP_RIDE_FEES_NGN[pickupRide];

  const quote = useMemo(() => {
    if (!unit) return null;
    const baseQuote = calculateBookingQuote(unit, checkIn, checkOut, guests);
    if (!baseQuote || pickupFeeNGN === 0) return baseQuote;
    return {
      ...baseQuote,
      totalAmountNGN: Number(baseQuote.totalAmountNGN) + pickupFeeNGN,
    };
  }, [unit, checkIn, checkOut, guests, pickupFeeNGN]);

  if (!unit || !quote) return null;

  const totalNGN = Number(quote.totalAmountNGN);
  const branchPhone =
    LOCATION_PHONES[unit.location] ?? LOCATION_PHONES[unit.city] ?? '';

  const composedRequests = (() => {
    const parts: string[] = [];
    if (pickupRide !== 'NONE') {
      const details = [
        PICKUP_RIDE_LABELS[pickupRide],
        pickupPoint.trim() ? `Point: ${pickupPoint.trim()}` : '',
        pickupArrivalTime.trim() ? `Arrival: ${pickupArrivalTime.trim()}` : '',
      ]
        .filter(Boolean)
        .join(' • ');
      parts.push(`[Pickup Service: ${details}]`);
    }
    if (specialRequests.trim()) {
      parts.push(specialRequests.trim());
    }
    return parts.join(' | ') || undefined;
  })();

  const handleConfirmAndPay = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const cleanName = fullName.trim();
    const cleanEmail = email.trim();
    const cleanPhone = phone.trim();

    if (!availability.available) {
      setFormError(availability.reason || 'Selected dates are unavailable.');
      return;
    }

    if (!cleanName || !cleanEmail || !cleanPhone) {
      setFormError(
        'Please enter your full name, email address, and phone number.'
      );
      return;
    }

    if (pickupRide !== 'NONE' && !pickupPoint.trim()) {
      setFormError(
        'Please specify your pickup location (airport terminal or street/station address).'
      );
      return;
    }

    if (!Number.isFinite(totalNGN) || totalNGN <= 0) {
      setFormError(
        'Please select valid check-in and check-out dates so the booking total can be calculated.'
      );
      return;
    }

    setIsProcessing(true);

    try {
      const selectedGateway: PaymentGateway = DEFAULT_GATEWAY;
      setGateway(selectedGateway);

      const guestInfo: GuestInfo = {
        fullName: cleanName,
        email: cleanEmail,
        phone: cleanPhone,
        country: country.trim() || 'Nigeria',
        specialRequests: composedRequests,
      };

      const redirectUrl = `${getSafePublicOrigin()}/?payment=flutterwave`;

      let holdBookingReference: string | undefined;
      try {
        const holdRes = await fetch('/api/bookings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            unitId: unit.id,
            checkIn,
            checkOut,
            guests,
            guest: guestInfo,
            gateway: selectedGateway,
            currency,
            bookingSource: 'INITIAL_BOOKING',
          }),
        });
        const holdData = await holdRes.json().catch(() => null);
        if (holdRes.ok && holdData?.booking?.bookingReference) {
          holdBookingReference = String(holdData.booking.bookingReference);
        }
      } catch {
        // Proceed to initialize checkout if hold creation is unavailable
      }

      const initRes = await fetch('/api/payments/initialize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gateway: selectedGateway,
          amountNGN: totalNGN,
          currency,
          customerEmail: cleanEmail,
          customerName: cleanName,
          bookingReference: holdBookingReference,
          redirectUrl,
        }),
      });

      const initData = await initRes.json().catch(() => null);
      if (!initRes.ok) {
        setFormError(
          initData?.error || 'Could not initialize Flutterwave checkout.'
        );
        setIsProcessing(false);
        return;
      }

      const paymentReference =
        typeof initData?.paymentReference === 'string' &&
        initData.paymentReference
          ? initData.paymentReference
          : `${selectedGateway.toUpperCase()}-TX-${Date.now()}`;

      const authorizationUrl =
        typeof initData?.authorizationUrl === 'string'
          ? initData.authorizationUrl
          : '';

      if (!authorizationUrl) {
        setFormError(
          'Flutterwave hosted checkout link was not returned. Please try again.'
        );
        setIsProcessing(false);
        return;
      }

      const pendingPayload: PendingCheckoutPayload = {
        unitId: unit.id,
        bookingReference: holdBookingReference,
        checkIn,
        checkOut,
        guests,
        guest: guestInfo,
        quote,
        gateway: selectedGateway,
        paymentReference,
        currency,
        createdAt: new Date().toISOString(),
      };

      if (typeof window !== 'undefined') {
        window.sessionStorage.setItem(
          PENDING_CHECKOUT_STORAGE_KEY,
          JSON.stringify(pendingPayload)
        );
        window.location.assign(authorizationUrl);
      }
    } catch {
      setFormError('Network error while initializing Flutterwave payment.');
      setIsProcessing(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <div
        style={{
          transform: `translate3d(${dragOffset.x}px, ${dragOffset.y}px, 0)`,
        }}
        className="bg-white rounded-xl max-w-4xl w-full shadow-2xl border border-stone-200 overflow-hidden my-8"
      >
        {/* Draggable Modal Header */}
        <div
          onPointerDown={handleHeaderPointerDown}
          title="Drag header to move booking popup"
          className={`bg-[#19191a] text-white px-6 py-4 flex items-center justify-between select-none touch-none ${
            isDragging ? 'cursor-grabbing' : 'cursor-grab'
          }`}
        >
          <div>
            <span className="text-[11px] uppercase tracking-[0.2em] text-[#dfa974] font-semibold">
              Abmato Vacation Home &bull; {unit.unitCode}
              {branchPhone ? ` • Desk: ${branchPhone}` : ''} &bull; Drag to Move
            </span>
            <h2 className="font-serif text-xl sm:text-2xl font-bold">
              {unit.name}
            </h2>
          </div>
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={onClose}
            className="text-stone-300 hover:text-white text-2xl leading-none px-2 cursor-pointer"
            aria-label="Close booking modal"
          >
            &times;
          </button>
        </div>

        {confirmedRecord ? (
          <div className="p-6 sm:p-8 space-y-6">
            <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs uppercase tracking-wider font-bold text-emerald-700">
                  Reservation &amp; Payment Confirmed
                </p>
                {pickupRide !== 'NONE' && (
                  <span className="bg-amber-100 text-amber-900 border border-amber-300 text-xs font-bold px-3 py-1 rounded-full">
                    Pickup Ride Requested ({PICKUP_RIDE_LABELS[pickupRide]})
                  </span>
                )}
              </div>
              <h3 className="font-serif text-2xl font-bold text-stone-900 mt-1">
                Booking Reference: {confirmedRecord.bookingReference}
              </h3>
              <p className="text-sm text-stone-600 mt-1">
                Payment processed via <strong>{confirmedRecord.gateway}</strong>{' '}
                (Ref:{' '}
                <span className="font-mono">
                  {confirmedRecord.paymentReference}
                </span>
                ).
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm bg-stone-50 p-5 rounded-lg border border-stone-200">
              <div>
                <p className="text-stone-500">Guest</p>
                <p className="font-semibold text-stone-900">
                  {confirmedRecord.guest.fullName}
                </p>
                <p className="text-stone-600">{confirmedRecord.guest.email}</p>
              </div>
              <div>
                <p className="text-stone-500">Stay Dates &amp; Guests</p>
                <p className="font-semibold text-stone-900">
                  {confirmedRecord.quote.checkIn} &rarr;{' '}
                  {confirmedRecord.quote.checkOut} ({confirmedRecord.quote.nights}{' '}
                  nights)
                </p>
                <p className="text-stone-600">
                  {confirmedRecord.quote.guests} Guest(s)
                </p>
              </div>
              <div>
                <p className="text-stone-500">Property</p>
                <p className="font-semibold text-stone-900">
                  {confirmedRecord.unit.name} &mdash; {confirmedRecord.unit.city}
                </p>
                {branchPhone && (
                  <p className="text-xs text-stone-500">Desk: {branchPhone}</p>
                )}
              </div>
              <div>
                <p className="text-stone-500">Total Paid</p>
                <p className="text-lg font-bold text-[#dfa974]">
                  {formatMoneyFromNGN(
                    confirmedRecord.quote.totalAmountNGN,
                    currency
                  )}
                </p>
              </div>
              {confirmedRecord.guest.specialRequests && (
                <div className="sm:col-span-2 pt-2 border-t border-stone-200">
                  <p className="text-stone-500">
                    Pickup Request &amp; Special Notes
                  </p>
                  <p className="font-medium text-stone-900">
                    {confirmedRecord.guest.specialRequests}
                  </p>
                </div>
              )}
            </div>

            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={onClose}
                className="bg-[#dfa974] hover:bg-[#c9925c] text-white font-semibold text-xs uppercase tracking-widest px-6 py-3 rounded transition"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <form
            onSubmit={handleConfirmAndPay}
            className="p-6 sm:p-8 grid grid-cols-1 lg:grid-cols-12 gap-8"
          >
            {/* Left Column: Stay Dates, Guest Info & Payment Gateway */}
            <div className="lg:col-span-7 space-y-6">
              <p className="text-sm text-stone-600 leading-relaxed">
                {unit.description}
              </p>

              {/* Dates & Guests */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold uppercase text-stone-600 mb-1">
                    Check-In
                  </label>
                  <input
                    type="date"
                    value={checkIn}
                    onChange={(e) => setCheckIn(e.target.value)}
                    className="w-full border border-stone-300 rounded px-3 py-2 text-sm text-stone-900 focus:outline-none focus:border-[#dfa974]"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-stone-600 mb-1">
                    Check-Out
                  </label>
                  <input
                    type="date"
                    value={checkOut}
                    onChange={(e) => setCheckOut(e.target.value)}
                    className="w-full border border-stone-300 rounded px-3 py-2 text-sm text-stone-900 focus:outline-none focus:border-[#dfa974]"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-stone-600 mb-1">
                    Guests (Max {unit.maxGuests})
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={unit.maxGuests}
                    value={guests}
                    onChange={(e) => setGuests(Number(e.target.value) || 1)}
                    className="w-full border border-stone-300 rounded px-3 py-2 text-sm text-stone-900 focus:outline-none focus:border-[#dfa974]"
                    required
                  />
                </div>
              </div>

              {/* Availability Status Banner */}
              {availability.available ? (
                <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium px-4 py-2.5 rounded">
                  &checkmark; Available for {quote.nights} night(s) from{' '}
                  {checkIn} to {checkOut}.
                </div>
              ) : (
                <div className="bg-red-50 border border-red-200 text-red-700 text-xs font-medium px-4 py-2.5 rounded">
                  &times; {availability.reason}
                </div>
              )}

              {/* Pickup Ride Service Selector */}
              <div className="bg-stone-50 border border-stone-200 rounded-lg p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-xs font-semibold uppercase text-stone-700">
                    Pickup Ride Service
                  </label>
                  <span className="text-xs font-semibold text-[#dfa974]">
                    {pickupFeeNGN > 0
                      ? `Pickup Included (+${formatMoneyFromNGN(
                          pickupFeeNGN,
                          currency
                        )})`
                      : 'Optional'}
                  </span>
                </div>
                <select
                  value={pickupRide}
                  onChange={(e) =>
                    setPickupRide(e.target.value as PickupRideOption)
                  }
                  className="w-full border border-stone-300 bg-white rounded px-3 py-2 text-sm text-stone-900 focus:outline-none focus:border-[#dfa974]"
                >
                  {(Object.keys(PICKUP_RIDE_LABELS) as PickupRideOption[]).map(
                    (opt) => (
                      <option key={opt} value={opt}>
                        {PICKUP_RIDE_LABELS[opt]}
                        {PICKUP_RIDE_FEES_NGN[opt] > 0
                          ? ` (${formatMoneyFromNGN(
                              PICKUP_RIDE_FEES_NGN[opt],
                              currency
                            )})`
                          : ''}
                      </option>
                    )
                  )}
                </select>

                {pickupRide !== 'NONE' && (
                  <>
                    <div className="bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold px-3 py-2 rounded">
                      &#10003; Pickup request will be attached to this booking
                      order.
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                      <div>
                        <label className="block text-xs font-semibold text-stone-600 mb-1">
                          {pickupRide === 'AIRPORT_PICKUP'
                            ? 'Airport / Terminal / Flight *'
                            : 'Pickup Location / Address *'}
                        </label>
                        <input
                          type="text"
                          value={pickupPoint}
                          onChange={(e) => setPickupPoint(e.target.value)}
                          placeholder={
                            pickupRide === 'AIRPORT_PICKUP'
                              ? 'e.g., Lagos Airport / Abuja Airport'
                              : 'e.g., Station, park, or street address'
                          }
                          className="w-full border border-stone-300 bg-white rounded px-3 py-2 text-sm text-stone-900 focus:outline-none focus:border-[#dfa974]"
                          required
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-stone-600 mb-1">
                          Arrival Time
                        </label>
                        <input
                          type="time"
                          value={pickupArrivalTime}
                          onChange={(e) => setPickupArrivalTime(e.target.value)}
                          className="w-full border border-stone-300 bg-white rounded px-3 py-2 text-sm text-stone-900 focus:outline-none focus:border-[#dfa974]"
                        />
                      </div>
                    </div>
                  </>
                )}
              </div>

              {/* Guest Details */}
              <div className="space-y-4">
                <h3 className="font-serif text-base font-bold text-stone-900 border-b border-stone-200 pb-2">
                  Guest Details
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">
                      Full Name *
                    </label>
                    <input
                      type="text"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="e.g., Chioma Nwosu"
                      className="w-full border border-stone-300 rounded px-3 py-2 text-sm text-stone-900 focus:outline-none focus:border-[#dfa974]"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">
                      Email Address *
                    </label>
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="guest@example.com"
                      className="w-full border border-stone-300 rounded px-3 py-2 text-sm text-stone-900 focus:outline-none focus:border-[#dfa974]"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">
                      Phone Number *
                    </label>
                    <input
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+234 800 000 0000"
                      className="w-full border border-stone-300 rounded px-3 py-2 text-sm text-stone-900 focus:outline-none focus:border-[#dfa974]"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">
                      Country / Region
                    </label>
                    <input
                      type="text"
                      value={country}
                      onChange={(e) => setCountry(e.target.value)}
                      className="w-full border border-stone-300 rounded px-3 py-2 text-sm text-stone-900 focus:outline-none focus:border-[#dfa974]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-stone-600 mb-1">
                    Special Requests (Late check-in, dietary notes, etc.)
                  </label>
                  <textarea
                    rows={2}
                    value={specialRequests}
                    onChange={(e) => setSpecialRequests(e.target.value)}
                    className="w-full border border-stone-300 rounded px-3 py-2 text-sm text-stone-900 focus:outline-none focus:border-[#dfa974]"
                  />
                </div>
              </div>

              {/* Payment Gateway (Auto-Selected) */}
              <div className="space-y-2.5">
                <h3 className="font-serif text-base font-bold text-stone-900 border-b border-stone-200 pb-2">
                  Payment Gateway
                </h3>
                <div className="grid grid-cols-1 gap-3">
                  {GATEWAYS.map((item) => (
                    <div
                      key={item.id}
                      aria-selected="true"
                      className="text-left p-3.5 rounded-lg border border-[#dfa974] bg-amber-50/70 ring-1 ring-[#dfa974]"
                    >
                      <p className="font-bold text-sm text-stone-900">
                        {item.label}
                      </p>
                      <p className="text-[11px] text-stone-500 mt-0.5 leading-snug">
                        {item.subtitle}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Right Column: Live Price Breakdown & Pay CTA */}
            <div className="lg:col-span-5 bg-stone-50 border border-stone-200 rounded-xl p-5 flex flex-col justify-between space-y-6">
              <div className="space-y-4">
                <img
                  src={unit.heroImage}
                  alt={unit.name}
                  className="w-full h-40 object-cover rounded-lg"
                />

                <h3 className="font-serif text-lg font-bold text-stone-900">
                  Price Breakdown ({currency})
                </h3>

                <div className="space-y-2.5 text-sm border-t border-b border-stone-200 py-4">
                  <div className="flex justify-between text-stone-700">
                    <span>
                      {formatMoneyFromNGN(unit.nightlyRateNGN, currency)}{' '}
                      &times; {quote.nights || 1} night(s)
                    </span>
                    <span className="font-medium">
                      {formatMoneyFromNGN(quote.nightlySubtotalNGN, currency)}
                    </span>
                  </div>

                  {pickupFeeNGN > 0 && (
                    <div className="flex justify-between text-stone-700">
                      <span>{PICKUP_RIDE_LABELS[pickupRide]}</span>
                      <span className="font-medium">
                        {formatMoneyFromNGN(pickupFeeNGN, currency)}
                      </span>
                    </div>
                  )}

                  <div className="flex justify-between text-stone-700">
                    <span>Cleaning &amp; Housekeeping Fee</span>
                    <span className="font-medium">
                      {formatMoneyFromNGN(quote.cleaningFeeNGN, currency)}
                    </span>
                  </div>

                  <div className="flex justify-between text-stone-700">
                    <span>
                      Service Fee ({Math.round(unit.serviceFeeRate * 100)}%)
                    </span>
                    <span className="font-medium">
                      {formatMoneyFromNGN(quote.serviceFeeNGN, currency)}
                    </span>
                  </div>

                  <div className="flex justify-between text-stone-700">
                    <span>VAT &amp; Hospitality Tax (7.5%)</span>
                    <span className="font-medium">
                      {formatMoneyFromNGN(quote.taxNGN, currency)}
                    </span>
                  </div>
                </div>

                <div className="flex items-baseline justify-between">
                  <span className="font-bold text-stone-900">Total Amount</span>
                  <span className="text-2xl font-bold text-[#dfa974]">
                    {formatMoneyFromNGN(quote.totalAmountNGN, currency)}
                  </span>
                </div>
              </div>

              <div className="space-y-3">
                {formError && (
                  <p className="text-xs text-red-600 font-medium bg-red-50 border border-red-200 rounded p-2.5">
                    {formError}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={!availability.available || isProcessing}
                  className="w-full bg-[#dfa974] hover:bg-[#c9925c] disabled:bg-stone-300 disabled:cursor-not-allowed text-white font-semibold text-xs uppercase tracking-widest py-3.5 rounded transition shadow-sm"
                >
                  {isProcessing
                    ? `Processing via ${gateway}...`
                    : `Pay ${formatMoneyFromNGN(
                        quote.totalAmountNGN,
                        currency
                      )} Now`}
                </button>

                <p className="text-[11px] text-center text-stone-500">
                  Instant reservation lock upon Flutterwave payment confirmation
                  with Abmato Vacation Home.
                </p>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}