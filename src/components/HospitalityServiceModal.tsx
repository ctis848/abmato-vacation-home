'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  ABMATO_LOCATIONS,
  ABMATO_PROPERTIES,
  ABMATO_SERVICE_MENU,
} from '@/data/properties';
import { formatMoneyFromNGN } from '@/lib/pricing';
import {
  CurrencyCode,
  HospitalityServiceRequest,
  LocationName,
  MenuChartItem,
  MenuPaymentMode,
  ServiceDepartment,
} from '@/types/booking';

interface HospitalityServiceModalProps {
  currency: CurrencyCode;
  defaultLocation?: LocationName;
  defaultDepartment?: ServiceDepartment;
  onClose: () => void;
  onRequestSubmitted: (req: HospitalityServiceRequest) => void;
}

const DEPARTMENTS: ServiceDepartment[] = ['Room Service', 'Bar', 'Kitchen'];

export default function HospitalityServiceModal({
  currency,
  defaultLocation = 'Abuja',
  defaultDepartment = 'Room Service',
  onClose,
  onRequestSubmitted,
}: HospitalityServiceModalProps) {
  const [location, setLocation] = useState<LocationName>(defaultLocation);
  const [department, setDepartment] =
    useState<ServiceDepartment>(defaultDepartment);

  const locationUnits = useMemo(
    () => ABMATO_PROPERTIES.filter((u) => u.location === location),
    [location]
  );

  const [roomOrApartment, setRoomOrApartment] = useState<string>(
    locationUnits[0]?.name ?? 'Abmato Abuja - Room 101'
  );
  const [bookingReference, setBookingReference] = useState<string>('');
  const [guestName, setGuestName] = useState<string>('');
  const [paymentMode, setPaymentMode] =
    useState<MenuPaymentMode>('BILL_TO_ROOM');
  const [paymentReference, setPaymentReference] = useState<string>('');
  const [menuItems, setMenuItems] = useState<MenuChartItem[]>(() =>
    ABMATO_SERVICE_MENU.map((m) => ({
      ...m,
      isAvailable: true,
      updatedAt: '2026-12-12T08:00:00.000Z',
    }))
  );
  const [selectedMenuIds, setSelectedMenuIds] = useState<string[]>([]);
  const [customNotes, setCustomNotes] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submittedRequest, setSubmittedRequest] =
    useState<HospitalityServiceRequest | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/menu-chart', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !Array.isArray(data?.items) || data.items.length === 0)
          return;
        setMenuItems(data.items as MenuChartItem[]);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const deptMenuItems = useMemo(
    () => menuItems.filter((m) => m.isAvailable && m.department === department),
    [menuItems, department]
  );

  const selectedItems = useMemo(
    () => menuItems.filter((m) => selectedMenuIds.includes(m.id)),
    [menuItems, selectedMenuIds]
  );

  const estimatedTotalNGN = useMemo(
    () =>
      selectedItems.reduce(
        (sum, item) => sum + (Number(item.priceNGN) || 0),
        0
      ),
    [selectedItems]
  );

  const toggleMenuItem = (id: string) => {
    setSelectedMenuIds((prev: string[]) =>
      prev.includes(id) ? prev.filter((x: string) => x !== id) : [...prev, id]
    );
  };

  const handleLocationChange = (nextLoc: LocationName) => {
    setLocation(nextLoc);
    const firstUnit = ABMATO_PROPERTIES.find((u) => u.location === nextLoc);
    if (firstUnit) {
      setRoomOrApartment(firstUnit.name);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const summary =
      selectedItems.length > 0
        ? selectedItems.map((i) => i.name).join(', ')
        : customNotes.trim() || `${department} Request`;

    if (!guestName.trim()) {
      setErrorMsg('Please enter your name for service dispatch.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/service-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          location,
          roomOrApartment,
          bookingReference: bookingReference.trim() || undefined,
          guestName: guestName.trim(),
          department,
          itemsSummary: summary,
          estimatedTotalNGN,
          paymentMode,
          paymentReference:
            paymentMode === 'PAID_UPFRONT'
              ? paymentReference.trim() || `PAID-${Date.now()}`
              : undefined,
          notes: customNotes.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.request) {
        setErrorMsg(data.error || 'Could not submit service request.');
        setSubmitting(false);
        return;
      }

      const created = data.request as HospitalityServiceRequest;
      setSubmittedRequest(created);
      onRequestSubmitted(created);
      setSubmitting(false);
    } catch {
      setErrorMsg('Network error submitting service request.');
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white rounded-xl max-w-2xl w-full shadow-2xl border border-stone-200 overflow-hidden my-8">
        <div className="bg-[#19191a] text-white px-6 py-4 flex items-center justify-between">
          <div>
            <p className="text-[11px] uppercase tracking-[0.2em] text-[#dfa974] font-bold">
              Abmato Vacation Home &bull; Menu Chart &amp; Guest Hospitality
            </p>
            <h3 className="font-serif text-xl font-bold mt-0.5">
              Room Service, Bar &amp; Kitchen Request
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-stone-300 hover:text-white text-2xl leading-none"
          >
            &times;
          </button>
        </div>

        {submittedRequest ? (
          <div className="p-6 space-y-4 text-sm">
            <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-4 space-y-1">
              <p className="text-xs uppercase tracking-wider font-bold text-emerald-800">
                Request Sent to Kitchen &amp; Frontdesk &bull;{' '}
                {submittedRequest.requestId}
              </p>
              <p className="font-serif text-lg font-bold text-stone-900">
                {submittedRequest.department} — {submittedRequest.location}
              </p>
              <p className="text-stone-700">
                <strong>Room / Unit:</strong> {submittedRequest.roomOrApartment}
              </p>
              <p className="text-stone-700">
                <strong>Items:</strong> {submittedRequest.itemsSummary}
              </p>
              <p className="text-stone-700">
                <strong>Billing Status:</strong>{' '}
                {submittedRequest.paymentMode === 'PAID_UPFRONT'
                  ? 'Paid During Request (Not added to Guest Bill)'
                  : submittedRequest.estimatedTotalNGN > 0
                  ? 'Listed on Guest Bill'
                  : 'Complimentary'}
              </p>
              <p className="text-stone-700">
                <strong>Total:</strong>{' '}
                {submittedRequest.estimatedTotalNGN === 0
                  ? 'Complimentary'
                  : formatMoneyFromNGN(
                      submittedRequest.estimatedTotalNGN,
                      currency
                    )}
              </p>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="bg-[#dfa974] hover:bg-[#c9925c] text-white text-xs font-semibold uppercase tracking-widest px-6 py-2.5 rounded transition"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="p-6 space-y-4 text-sm">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-stone-600 mb-1">
                  Location
                </label>
                <select
                  value={location}
                  onChange={(e) =>
                    handleLocationChange(e.target.value as LocationName)
                  }
                  className="w-full border border-stone-300 rounded px-3 py-2 text-sm"
                >
                  {ABMATO_LOCATIONS.map((loc) => (
                    <option key={loc.id} value={loc.id}>
                      {loc.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-stone-600 mb-1">
                  Department
                </label>
                <select
                  value={department}
                  onChange={(e) =>
                    setDepartment(e.target.value as ServiceDepartment)
                  }
                  className="w-full border border-stone-300 rounded px-3 py-2 text-sm"
                >
                  {DEPARTMENTS.map((dept) => (
                    <option key={dept} value={dept}>
                      {dept}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-stone-600 mb-1">
                  Room / Apartment
                </label>
                <select
                  value={roomOrApartment}
                  onChange={(e) => setRoomOrApartment(e.target.value)}
                  className="w-full border border-stone-300 rounded px-3 py-2 text-sm"
                >
                  {locationUnits.map((u) => (
                    <option key={u.id} value={u.name}>
                      {u.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-stone-600 mb-1">
                  Guest Name
                </label>
                <input
                  type="text"
                  value={guestName}
                  onChange={(e) => setGuestName(e.target.value)}
                  className="w-full border border-stone-300 rounded px-3 py-2 text-sm"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-stone-600 mb-1">
                  Booking Reference (Optional for Guest Bill)
                </label>
                <input
                  type="text"
                  value={bookingReference}
                  onChange={(e) => setBookingReference(e.target.value)}
                  placeholder="e.g. ABM-2026-..."
                  className="w-full border border-stone-300 rounded px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-semibold text-stone-600">
                Available {department} Menu Chart
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {deptMenuItems.map((item) => {
                  const checked = selectedMenuIds.includes(item.id);
                  return (
                    <label
                      key={item.id}
                      className={`flex items-start justify-between gap-3 border rounded-lg p-3 cursor-pointer transition ${
                        checked
                          ? 'border-[#dfa974] bg-amber-50/60'
                          : 'border-stone-200 hover:border-stone-300'
                      }`}
                    >
                      <div className="flex items-start gap-2">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleMenuItem(item.id)}
                          className="mt-0.5 accent-[#dfa974]"
                        />
                        <div>
                          <p className="font-semibold text-stone-900 text-xs">
                            {item.name}
                          </p>
                          <p className="text-[11px] text-stone-500">
                            {item.description}
                          </p>
                        </div>
                      </div>
                      <span className="text-xs font-bold text-[#dfa974] shrink-0">
                        {formatMoneyFromNGN(item.priceNGN, currency)}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-[#f9f8f6] border border-stone-200 rounded-lg p-3">
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Payment Option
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
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    Payment Receipt / Reference
                  </label>
                  <input
                    type="text"
                    value={paymentReference}
                    onChange={(e) => setPaymentReference(e.target.value)}
                    placeholder="Flutterwave / payment ref"
                    className="w-full border border-stone-300 bg-white rounded px-3 py-2 text-sm"
                  />
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-stone-600 mb-1">
                Special Instructions / Custom Request
              </label>
              <textarea
                rows={2}
                value={customNotes}
                onChange={(e) => setCustomNotes(e.target.value)}
                className="w-full border border-stone-300 rounded px-3 py-2 text-sm"
              />
            </div>

            {errorMsg && (
              <p className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded p-2.5">
                {errorMsg}
              </p>
            )}

            <div className="border-t border-stone-200 pt-3 flex items-center justify-between">
              <div>
                <p className="text-xs text-stone-500">
                  {paymentMode === 'PAID_UPFRONT'
                    ? 'Paid During Request'
                    : 'Added to Guest Bill'}
                </p>
                <p className="text-lg font-bold text-[#dfa974]">
                  {estimatedTotalNGN === 0
                    ? 'Complimentary'
                    : formatMoneyFromNGN(estimatedTotalNGN, currency)}
                </p>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="bg-[#19191a] hover:bg-stone-800 disabled:opacity-60 text-white text-xs font-semibold uppercase tracking-wider px-5 py-2.5 rounded transition"
              >
                {submitting ? 'Submitting...' : 'Submit Request'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}