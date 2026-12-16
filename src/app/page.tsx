'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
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
  PropertyCategory,
  PropertyUnit,
  ServiceDepartment,
} from '@/types/booking';

const CATEGORIES: Array<'All' | PropertyCategory> = [
  'All',
  'Hotel Suite',
  'Vacation Villa',
  'Penthouse Apartment',
  'Beachfront Residence',
];

const HOSPITALITY_MENU: Record<
  ServiceDepartment,
  Array<{ id: string; label: string; priceNGN: number; note: string }>
> = {
  'Room Service': [
    {
      id: 'rs-concierge',
      label: 'Express Turn-Down & Linen Refresh',
      priceNGN: 0,
      note: 'Complimentary in-stay housekeeping & towel refresh',
    },
    {
      id: 'rs-airport',
      label: 'Private Airport / City Chauffeur Pickup',
      priceNGN: 35000,
      note: 'Dedicated Abmato dispatch vehicle',
    },
    {
      id: 'rs-laundry',
      label: 'Same-Day Executive Laundry & Pressing',
      priceNGN: 15000,
      note: 'Picked up & returned to your room/apartment',
    },
  ],
  Bar: [
    {
      id: 'bar-chapman',
      label: 'Signature Abmato Classic Chapman Pitcher',
      priceNGN: 7500,
      note: 'Chilled citrus bitters, cucumber & grenadine',
    },
    {
      id: 'bar-mocktail',
      label: 'Hibiscus (Zobo) Ginger Citrus Cooler',
      priceNGN: 5500,
      note: 'House-brewed spiced hibiscus & fresh lime',
    },
    {
      id: 'bar-espresso',
      label: 'Double Espresso & Artisanal Pastries',
      priceNGN: 8000,
      note: 'Freshly pulled espresso bar selection',
    },
  ],
  Kitchen: [
    {
      id: 'kit-jollof',
      label: 'Abmato Smoky Jollof & Grilled Chicken Platter',
      priceNGN: 12500,
      note: 'Served hot with plantain, coleslaw & pepper sauce',
    },
    {
      id: 'kit-suya',
      label: 'Charcoal Beef Suya & Yam Fries Feast',
      priceNGN: 11000,
      note: 'Yaji-spiced prime beef skewers with onions & tomatoes',
    },
    {
      id: 'kit-breakfast',
      label: 'Abmato Full Continental & Nigerian Breakfast',
      priceNGN: 9500,
      note: 'Eggs, toast/yam, sausages, fruit & fresh juice',
    },
  ],
};

function offsetDateIso(daysFromNow: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysFromNow);
  return d.toISOString().slice(0, 10);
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

function isUnitAvailable(
  unit: PropertyUnit,
  checkIn: string,
  checkOut: string
): boolean {
  if (!checkIn || !checkOut) return true;
  const start = new Date(checkIn).getTime();
  const end = new Date(checkOut).getTime();
  if (Number.isNaN(start) || Number.isNaN(end) || end <= start) return true;

  return !unit.blockedDateRanges.some((range) => {
    const { from, to } = extractBlockedBounds(range);
    if (!from || !to) return false;
    const bStart = new Date(from).getTime();
    const bEnd = new Date(to).getTime();
    if (Number.isNaN(bStart) || Number.isNaN(bEnd)) return false;
    return start < bEnd && end > bStart;
  });
}

export default function HomePage() {
  const [currency, setCurrency] = useState<CurrencyCode>('NGN');
  const [catalog, setCatalog] = useState<PropertyUnit[]>(ABMATO_PROPERTIES);
  const [selectedLocation, setSelectedLocation] = useState<
    'All' | LocationName
  >('All');
  const [selectedCategory, setSelectedCategory] = useState<
    'All' | PropertyCategory
  >('All');
  const [checkIn, setCheckIn] = useState<string>('');
  const [checkOut, setCheckOut] = useState<string>('');
  const [guests, setGuests] = useState<number>(2);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [copyrightYear, setCopyrightYear] = useState<number>(2026);

  // Room Service / Bar / Kitchen Guest Request State
  const [serviceLocation, setServiceLocation] = useState<LocationName>('Abuja');
  const [serviceDepartment, setServiceDepartment] =
    useState<ServiceDepartment>('Kitchen');
  const [selectedMenuId, setSelectedMenuId] = useState<string>('kit-jollof');
  const [serviceRoomOrApt, setServiceRoomOrApt] = useState<string>('');
  const [serviceGuestName, setServiceGuestName] = useState<string>('');
  const [serviceNotes, setServiceNotes] = useState<string>('');
  const [serviceSubmitting, setServiceSubmitting] = useState<boolean>(false);
  const [submittedServiceTicket, setSubmittedServiceTicket] =
    useState<HospitalityServiceRequest | null>(null);
  const [serviceError, setServiceError] = useState<string | null>(null);

  const [detailUnit, setDetailUnit] = useState<PropertyUnit | null>(null);
  const [bookingUnit, setBookingUnit] = useState<PropertyUnit | null>(null);
  const [bookings, setBookings] = useState<BookingRecord[]>([]);
  const [bookingsModalOpen, setBookingsModalOpen] = useState<boolean>(false);

  useEffect(() => {
    let active = true;

    async function syncLiveCatalog() {
      try {
        const propRes = await fetch('/api/properties', { cache: 'no-store' });
        if (!active) return;

        const now = new Date();
        setCopyrightYear(now.getFullYear());
        setCheckIn((prev) => prev || offsetDateIso(2));
        setCheckOut((prev) => prev || offsetDateIso(5));

        if (propRes.ok) {
          const propData = await propRes.json();
          if (Array.isArray(propData.units) && propData.units.length > 0) {
            setCatalog(propData.units as PropertyUnit[]);
          }
        }
      } catch {
        // Fallback to static catalog
      }
    }

    void syncLiveCatalog();
    return () => {
      active = false;
    };
  }, []);

  const refreshBookings = useCallback(async () => {
    try {
      const res = await fetch('/api/bookings', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.bookings)) {
          setBookings(data.bookings);
        }
      }
    } catch {
      // Ignore network error on background refresh
    }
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

  const locationRoomsForSelectedLocation = useMemo(() => {
    return catalog.filter((u) => u.location === serviceLocation);
  }, [catalog, serviceLocation]);

  const handleServiceDepartmentChange = (dept: ServiceDepartment) => {
    setServiceDepartment(dept);
    const firstItem = HOSPITALITY_MENU[dept][0];
    if (firstItem) {
      setSelectedMenuId(firstItem.id);
    }
  };

  const handleSubmitServiceRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setServiceError(null);
    setSubmittedServiceTicket(null);

    const chosenMenuItem = HOSPITALITY_MENU[serviceDepartment].find(
      (m) => m.id === selectedMenuId
    );
    const roomLabel =
      serviceRoomOrApt.trim() ||
      locationRoomsForSelectedLocation[0]?.name ||
      `Abmato ${serviceLocation} — Room 101`;

    if (!serviceGuestName.trim()) {
      setServiceError('Please enter your name for the order.');
      return;
    }

    setServiceSubmitting(true);
    try {
      const res = await fetch('/api/service-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          location: serviceLocation,
          roomOrApartment: roomLabel,
          guestName: serviceGuestName.trim(),
          department: serviceDepartment,
          itemsSummary: chosenMenuItem
            ? `1x ${chosenMenuItem.label}`
            : serviceDepartment,
          estimatedTotalNGN: chosenMenuItem?.priceNGN ?? 0,
          notes: serviceNotes.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.request) {
        setServiceError(data.error || 'Could not submit service request.');
        setServiceSubmitting(false);
        return;
      }
      setSubmittedServiceTicket(data.request as HospitalityServiceRequest);
      setServiceNotes('');
      setServiceSubmitting(false);
    } catch {
      setServiceError('Network error submitting request.');
      setServiceSubmitting(false);
    }
  };

  const filteredProperties = useMemo(() => {
    return catalog.filter((unit) => {
      if (selectedLocation !== 'All' && unit.location !== selectedLocation) {
        return false;
      }
      if (selectedCategory !== 'All' && unit.category !== selectedCategory) {
        return false;
      }
      if (guests > unit.maxGuests) {
        return false;
      }
      if (!isUnitAvailable(unit, checkIn, checkOut)) {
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
          unit.category.toLowerCase().includes(q) ||
          unit.amenities.some((a) => a.toLowerCase().includes(q));
        if (!matches) return false;
      }
      return true;
    });
  }, [
    catalog,
    selectedLocation,
    selectedCategory,
    guests,
    checkIn,
    checkOut,
    searchQuery,
  ]);

  const activeLocationSpec = useMemo(() => {
    if (selectedLocation === 'All') return null;
    return ABMATO_LOCATIONS.find((l) => l.id === selectedLocation) ?? null;
  }, [selectedLocation]);

  const handleBookingCreated = (record: BookingRecord) => {
    setBookings((prev) => [record, ...prev]);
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
        onOpenBookingsModal={() => setBookingsModalOpen(true)}
      />

      {/* Hero Section */}
      <section className="relative bg-[#19191a] text-white overflow-hidden">
        <div
          className="absolute inset-0 bg-cover bg-center opacity-45"
          style={{ backgroundImage: "url('/img/hero/hero-1.jpg')" }}
        />
        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-20 lg:py-28 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-7 space-y-5">
            <p className="text-xs uppercase tracking-[0.25em] text-[#dfa974] font-semibold">
              Abmato Vacation Home &bull; Abuja &bull; Lagos &bull; Ogbomosho
            </p>
            <h1 className="font-serif text-4xl sm:text-5xl lg:text-6xl font-bold leading-tight">
              Abmato Vacation Home Across Nigeria.
            </h1>
            <p className="text-stone-200 text-base sm:text-lg max-w-2xl leading-relaxed">
              Hospitality across <strong>Abuja</strong>, <strong>Lagos</strong>,
              and <strong>Ogbomosho</strong> with 15 rooms &amp; apartments,
              live Room Service, Bar &amp; Kitchen ordering, and instant online
              payment in NGN, USD, EUR, or GBP.
            </p>
            <div className="flex flex-wrap items-center gap-4 pt-2">
              <a
                href="#rooms"
                className="bg-[#dfa974] hover:bg-[#c9925c] text-white text-xs font-semibold uppercase tracking-widest px-6 py-3.5 rounded transition shadow-md"
              >
                Explore Rooms
              </a>
              <a
                href="#hospitality-desk"
                className="border border-white/40 hover:border-[#dfa974] hover:text-[#dfa974] text-white text-xs font-semibold uppercase tracking-widest px-6 py-3.5 rounded transition"
              >
                Room Service, Bar &amp; Kitchen
              </a>
            </div>
          </div>

          {/* Search & Availability Widget */}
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
                    All Locations (Abuja, Lagos, Ogbomosho)
                  </option>
                  {ABMATO_LOCATIONS.map((loc) => (
                    <option key={loc.id} value={loc.id}>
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
                    onChange={(e) => setGuests(Number(e.target.value))}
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
                    placeholder="e.g. Room 101, Lagos Apt"
                    className="w-full border border-stone-300 rounded px-3 py-2 focus:outline-none focus:border-[#dfa974]"
                  />
                </div>
              </div>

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

      {/* Three Locations Overview Strip */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 -mt-6 relative z-10 w-full">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {ABMATO_LOCATIONS.map((loc) => {
            const isSelected = selectedLocation === loc.id;
            return (
              <button
                key={loc.id}
                type="button"
                onClick={() =>
                  setSelectedLocation(isSelected ? 'All' : loc.id)
                }
                className={`text-left rounded-xl p-4 border transition shadow-sm ${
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
                <p className="text-xs text-[#dfa974] mt-1">{loc.website}</p>
              </button>
            );
          })}
        </div>
      </section>

      {/* Rooms & Apartments Catalog */}
      <section
        id="rooms"
        className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 w-full"
      >
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-8">
          <div>
            <p className="text-xs uppercase tracking-[0.2em] text-[#dfa974] font-bold">
              {activeLocationSpec
                ? `${activeLocationSpec.name} — ${activeLocationSpec.cityLabel}`
                : 'Abuja • Lagos • Ogbomosho'}
            </p>
            <h2 className="font-serif text-3xl sm:text-4xl font-bold text-stone-900 mt-1">
              Rooms &amp; Vacation Apartments
            </h2>
          </div>

          <div className="flex flex-wrap gap-2">
            {CATEGORIES.map((cat) => {
              const active = selectedCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition ${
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
              onClick={() => {
                setSelectedLocation('All');
                setSelectedCategory('All');
                setGuests(1);
                setSearchQuery('');
              }}
              className="bg-[#dfa974] text-white text-xs font-semibold uppercase tracking-wider px-5 py-2.5 rounded"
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

      {/* Room Service, Bar & Kitchen Ordering Desk */}
      <section
        id="hospitality-desk"
        className="bg-white border-y border-stone-200 py-14"
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div className="lg:col-span-5 space-y-4">
            <p className="text-xs uppercase tracking-[0.2em] text-[#dfa974] font-bold">
              In-Stay Hospitality
            </p>
            <h2 className="font-serif text-3xl font-bold text-stone-900">
              Room Service, Bar &amp; Kitchen
            </h2>
            <p className="text-sm text-stone-600 leading-relaxed">
              Order fresh meals from our <strong>Kitchen</strong>, chilled
              drinks &amp; Chapman from our <strong>Bar</strong>, or request{' '}
              <strong>Room Service</strong> directly to your room or apartment
              across Abuja, Lagos, and Ogbomosho.
            </p>
            <div className="bg-[#f9f8f6] border border-stone-200 rounded-xl p-4 text-xs text-stone-700 space-y-1.5">
              <p className="font-bold text-stone-900 uppercase tracking-wider">
                Live Dispatch to Staff Portal
              </p>
              <p>
                Every guest order creates a live ticket in{' '}
                <strong>/admin</strong> so Kitchen, Bar, and Room Service teams
                can mark orders <em>Preparing</em> and <em>Delivered</em>.
              </p>
            </div>
          </div>

          <form
            onSubmit={handleSubmitServiceRequest}
            className="lg:col-span-7 bg-[#f9f8f6] border border-stone-200 rounded-xl p-6 space-y-4"
          >
            <div className="flex flex-wrap gap-2">
              {(['Room Service', 'Bar', 'Kitchen'] as ServiceDepartment[]).map(
                (dept) => (
                  <button
                    key={dept}
                    type="button"
                    onClick={() => handleServiceDepartmentChange(dept)}
                    className={`px-4 py-1.5 rounded-full text-xs font-semibold transition ${
                      serviceDepartment === dept
                        ? 'bg-[#19191a] text-white'
                        : 'bg-white text-stone-700 border border-stone-300 hover:border-[#dfa974]'
                    }`}
                  >
                    {dept}
                  </button>
                )
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-stone-600 mb-1">
                  Location
                </label>
                <select
                  value={serviceLocation}
                  onChange={(e) => {
                    const loc = e.target.value as LocationName;
                    setServiceLocation(loc);
                    setServiceRoomOrApt('');
                  }}
                  className="w-full border border-stone-300 bg-white rounded px-3 py-2 text-sm"
                >
                  {ABMATO_LOCATIONS.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-stone-600 mb-1">
                  Room or Apartment
                </label>
                <select
                  value={serviceRoomOrApt}
                  onChange={(e) => setServiceRoomOrApt(e.target.value)}
                  className="w-full border border-stone-300 bg-white rounded px-3 py-2 text-sm"
                >
                  <option value="">
                    {locationRoomsForSelectedLocation[0]?.name ??
                      `Abmato ${serviceLocation} — Room 101`}
                  </option>
                  {locationRoomsForSelectedLocation.map((r) => (
                    <option key={r.id} value={r.name}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-stone-600 mb-1">
                Select {serviceDepartment} Item
              </label>
              <select
                value={selectedMenuId}
                onChange={(e) => setSelectedMenuId(e.target.value)}
                className="w-full border border-stone-300 bg-white rounded px-3 py-2 text-sm"
              >
                {HOSPITALITY_MENU[serviceDepartment].map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label} —{' '}
                    {item.priceNGN === 0
                      ? 'Complimentary'
                      : formatMoneyFromNGN(item.priceNGN, currency)}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-stone-600 mb-1">
                  Guest Name
                </label>
                <input
                  type="text"
                  value={serviceGuestName}
                  onChange={(e) => setServiceGuestName(e.target.value)}
                  placeholder="Your full name"
                  className="w-full border border-stone-300 bg-white rounded px-3 py-2 text-sm"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-600 mb-1">
                  Special Notes (Optional)
                </label>
                <input
                  type="text"
                  value={serviceNotes}
                  onChange={(e) => setServiceNotes(e.target.value)}
                  placeholder="Spice level, delivery time..."
                  className="w-full border border-stone-300 bg-white rounded px-3 py-2 text-sm"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={serviceSubmitting}
              className="bg-[#dfa974] hover:bg-[#c9925c] disabled:opacity-60 text-white text-xs font-semibold uppercase tracking-wider px-6 py-3 rounded transition"
            >
              {serviceSubmitting
                ? 'Submitting Order...'
                : `Send ${serviceDepartment} Request`}
            </button>

            {serviceError && (
              <p className="text-xs font-medium text-red-600">{serviceError}</p>
            )}

            {submittedServiceTicket && (
              <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 text-xs text-emerald-900">
                <strong>Ticket {submittedServiceTicket.requestId}</strong>{' '}
                received for <strong>{submittedServiceTicket.department}</strong>{' '}
                at <strong>{submittedServiceTicket.location}</strong> (
                {submittedServiceTicket.roomOrApartment}) —{' '}
                {submittedServiceTicket.itemsSummary}.
              </div>
            )}
          </form>
        </div>
      </section>

      {/* Services Section */}
      <section
        id="services"
        className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 w-full"
      >
        <div className="text-center max-w-2xl mx-auto mb-10">
          <p className="text-xs uppercase tracking-[0.2em] text-[#dfa974] font-bold">
            Hospitality Standards
          </p>
          <h2 className="font-serif text-3xl sm:text-4xl font-bold text-stone-900 mt-1">
            Designed for Comfort &amp; Peace of Mind
          </h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {[
            {
              title: 'Three Nigerian Locations',
              desc: 'Abuja, Lagos, and Ogbomosho properties with 15 rooms & apartments and clear nightly rates.',
            },
            {
              title: 'Kitchen, Bar & Room Service',
              desc: 'Order meals, drinks, and room service with live status tracking from received to delivered.',
            },
            {
              title: 'Instant Booking & Receipts',
              desc: 'Real-time date availability, transparent fee breakdowns, and downloadable booking receipts.',
            },
          ].map((srv) => (
            <div
              key={srv.title}
              className="bg-white border border-stone-200 rounded-xl p-6 shadow-xs"
            >
              <h3 className="font-serif text-lg font-bold text-stone-900 mb-2">
                {srv.title}
              </h3>
              <p className="text-sm text-stone-600 leading-relaxed">
                {srv.desc}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* About & Footer */}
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
              Abmato Vacation Home hospitality platform across Abuja, Lagos, and
              Ogbomosho.
            </p>
          </div>

          <div>
            <h4 className="text-xs uppercase tracking-widest text-[#dfa974] font-bold mb-3">
              Locations &amp; Contacts
            </h4>
            <ul className="space-y-2 text-sm text-stone-300">
              <li>
                <strong>Abuja:</strong> 09160914077, 09048659724 &bull;
                info@abmatosabuja.com
              </li>
              <li>
                <strong>Lagos:</strong>  09011883185 &bull; 
                info@abmatoslagos.com
              </li>
              <li>
                <strong>Ogbomosho:</strong> 07041961027, 08160027749 &bull;
                info@abmatosogbomoso.com
              </li>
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
              GBP (£), and complete reservations via Paystack, Flutterwave, or
              Stripe.
            </p>
          </div>
        </div>

        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 flex flex-col sm:flex-row items-center justify-between text-xs text-stone-500 gap-2">
          <p>
            &copy; {copyrightYear} Abmato Vacation Home (www.abmatos.com). All
            rights reserved.
          </p>
          <p>Abuja &bull; Lagos &bull; Ogbomosho</p>
        </div>
      </footer>

      {/* Property Details Modal */}
      {detailUnit && (
        <PropertyDetailModal
          unit={detailUnit}
          currency={currency}
          onClose={() => setDetailUnit(null)}
          onProceedToBooking={(u) => {
            setDetailUnit(null);
            setBookingUnit(u);
          }}
        />
      )}

      {/* Booking & Payment Modal */}
      {bookingUnit && (
        <BookingModal
          unit={bookingUnit}
          currency={currency}
          initialCheckIn={checkIn}
          initialCheckOut={checkOut}
          initialGuests={guests}
          onClose={() => setBookingUnit(null)}
          onBookingConfirmed={handleBookingCreated}
        />
      )}

      {/* My Bookings Lookup Modal */}
      {bookingsModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-2xl w-full max-h-[85vh] overflow-y-auto shadow-2xl border border-stone-200">
            <div className="bg-[#19191a] text-white px-6 py-4 flex items-center justify-between sticky top-0">
              <div>
                <h3 className="font-serif text-lg font-bold">
                  Confirmed Reservations ({bookings.length})
                </h3>
                <p className="text-xs text-stone-400">
                  Booking references and payment receipts
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBookingsModalOpen(false)}
                className="text-stone-300 hover:text-white text-2xl leading-none"
              >
                &times;
              </button>
            </div>

            <div className="p-6 space-y-4">
              {bookings.length === 0 ? (
                <p className="text-sm text-stone-500 text-center py-8">
                  No reservations yet. Select any room and click &ldquo;Book
                  Now&rdquo; to create one.
                </p>
              ) : (
                bookings.map((b) => (
                  <div
                    key={b.bookingReference}
                    className="border border-stone-200 rounded-lg p-4 bg-[#f9f8f6] space-y-2 text-sm"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono font-bold text-stone-900">
                        {b.bookingReference}
                      </span>
                      <span className="text-xs font-semibold px-2.5 py-0.5 rounded bg-emerald-100 text-emerald-800">
                        {b.status} &bull; {b.gateway}
                      </span>
                    </div>
                    <p className="font-semibold text-stone-800">
                      {b.unit.name} ({b.unit.location} &bull; {b.unit.unitCode})
                    </p>
                    <p className="text-xs text-stone-600">
                      Guest: {b.guest.fullName} ({b.guest.email}) &bull;{' '}
                      {b.quote.checkIn} to {b.quote.checkOut} ({b.quote.nights}{' '}
                      nights)
                    </p>
                    <p className="text-sm font-bold text-[#dfa974]">
                      Total Paid:{' '}
                      {formatMoneyFromNGN(b.quote.totalAmountNGN, currency)}
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}