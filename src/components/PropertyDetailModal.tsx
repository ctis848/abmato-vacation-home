'use client';

import React, { useMemo, useState } from 'react';
import { CurrencyCode, PropertyUnit } from '@/types/booking';
import { formatMoneyFromNGN } from '@/lib/pricing';

interface PropertyDetailModalProps {
  unit: PropertyUnit | null;
  currency: CurrencyCode;
  onClose: () => void;
  onBackHome?: () => void;
  onProceedToBooking: (unit: PropertyUnit) => void;
}

function isAbmatoLagosCanadaOrAmerican(unit: PropertyUnit): boolean {
  const unitMeta = `${unit.id ?? ''} ${unit.propertyId ?? ''} ${unit.apartmentName ?? ''} ${unit.name ?? ''} ${unit.unitCode ?? ''}`.toLowerCase();
  const isAbmatoTenant =
    unitMeta.includes('abmato') || unitMeta.startsWith('abm-');
  const isLagosLocation =
    String(unit.location ?? '').toLowerCase() === 'lagos' ||
    String(unit.city ?? '').toLowerCase().includes('lagos') ||
    unitMeta.includes('los');
  const isCanadaOrAmerican =
    unitMeta.includes('canada') || unitMeta.includes('american');

  return isAbmatoTenant && isLagosLocation && isCanadaOrAmerican;
}

function getEffectiveAmenities(unit: PropertyUnit): string[] {
  const base = Array.isArray(unit.amenities) ? [...unit.amenities] : [];
  if (
    isAbmatoLagosCanadaOrAmerican(unit) &&
    !base.some((a) => a.toLowerCase().includes('ps5'))
  ) {
    base.push('PS5');
  }
  return base;
}

export default function PropertyDetailModal({
  unit,
  currency,
  onClose,
  onBackHome,
  onProceedToBooking,
}: PropertyDetailModalProps) {
  const [activeImageIndex, setActiveImageIndex] = useState<number>(0);

  const displayedAmenities = useMemo(
    () => (unit ? getEffectiveAmenities(unit) : []),
    [unit]
  );

  if (!unit) return null;

  const images =
    unit.gallery && unit.gallery.length > 0 ? unit.gallery : [unit.heroImage];
  const currentImage = images[activeImageIndex] ?? unit.heroImage;

  const handleBackHome = () => {
    if (onBackHome) {
      onBackHome();
    } else {
      onClose();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white rounded-xl max-w-4xl w-full shadow-2xl border border-stone-200 overflow-hidden my-8">
        {/* Top Bar */}
        <div className="bg-[#19191a] text-white px-6 py-4 flex items-center justify-between gap-4">
          <div>
            <span className="text-[11px] uppercase tracking-[0.2em] text-[#dfa974] font-semibold">
              {unit.category} &bull; {unit.unitCode}
            </span>
            <h2 className="font-serif text-xl sm:text-2xl font-bold">
              {unit.name}
            </h2>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={handleBackHome}
              className="text-xs font-semibold uppercase tracking-wider px-3 py-1.5 rounded border border-white/25 hover:border-[#dfa974] hover:text-[#dfa974] transition cursor-pointer"
            >
              &larr; Back to Home
            </button>

            <button
              type="button"
              onClick={onClose}
              className="text-stone-300 hover:text-white text-2xl leading-none px-2 cursor-pointer"
              aria-label="Close property details"
            >
              &times;
            </button>
          </div>
        </div>

        <div className="p-6 sm:p-8 space-y-6">
          {/* Main Gallery Image & Thumbnails */}
          <div className="space-y-3">
            <div className="relative h-72 sm:h-96 bg-stone-200 rounded-xl overflow-hidden">
              <img
                src={currentImage}
                alt={`${unit.name} view ${activeImageIndex + 1}`}
                className="w-full h-full object-cover"
              />
              <div className="absolute bottom-3 left-3 bg-[#19191a]/85 text-white text-xs px-3 py-1 rounded">
                {unit.city}, {unit.country} &bull; &#9733;{' '}
                {unit.rating.toFixed(2)} ({unit.reviewCount} reviews)
              </div>
            </div>

            {images.length > 1 && (
              <div className="flex items-center gap-3 overflow-x-auto pb-1">
                {images.map((imgSrc, idx) => {
                  const selected = idx === activeImageIndex;
                  return (
                    <button
                      key={`${imgSrc}-${idx}`}
                      type="button"
                      onClick={() => setActiveImageIndex(idx)}
                      className={`relative h-16 w-24 rounded-lg overflow-hidden border-2 shrink-0 transition cursor-pointer ${
                        selected
                          ? 'border-[#dfa974] ring-1 ring-[#dfa974]'
                          : 'border-transparent opacity-70 hover:opacity-100'
                      }`}
                    >
                      <img
                        src={imgSrc}
                        alt={`Thumbnail ${idx + 1}`}
                        className="w-full h-full object-cover"
                      />
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Description & Specs Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-7 space-y-5">
              <div>
                <h3 className="font-serif text-lg font-bold text-stone-900 mb-2">
                  About This Residence
                </h3>
                <p className="text-sm text-stone-600 leading-relaxed">
                  {unit.description}
                </p>
              </div>

              {/* Key Highlights */}
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-stone-500 mb-2.5">
                  Signature Highlights
                </h4>
                <div className="flex flex-wrap gap-2">
                  {unit.highlights.map((item) => (
                    <span
                      key={item}
                      className="bg-amber-50 border border-amber-200 text-stone-800 text-xs font-medium px-3 py-1 rounded-full"
                    >
                      &#10003; {item}
                    </span>
                  ))}
                </div>
              </div>

              {/* Full Amenities List */}
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-stone-500 mb-2.5">
                  Included Amenities
                </h4>
                <ul className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-sm text-stone-700">
                  {displayedAmenities.map((amenity) => (
                    <li key={amenity} className="flex items-center gap-2">
                      <span className="text-[#dfa974] font-bold">&bull;</span>
                      <span>{amenity}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            {/* Right Summary Box */}
            <div className="lg:col-span-5 bg-stone-50 border border-stone-200 rounded-xl p-5 space-y-4">
              <div>
                <span className="text-2xl font-bold text-[#dfa974]">
                  {formatMoneyFromNGN(unit.nightlyRateNGN, currency)}
                </span>
                <span className="text-sm text-stone-500"> / per night</span>
                <p className="text-xs text-stone-500 mt-1">
                  Cleaning fee:{' '}
                  {formatMoneyFromNGN(unit.cleaningFeeNGN, currency)} &bull;{' '}
                  {Math.round(unit.serviceFeeRate * 100)}% service fee
                </p>
              </div>

              <dl className="grid grid-cols-2 gap-y-2 text-sm border-t border-b border-stone-200 py-3">
                <dt className="text-stone-500">Floor Area:</dt>
                <dd className="font-semibold text-stone-900">
                  {unit.sizeSqm} sqm
                </dd>

                <dt className="text-stone-500">Max Guests:</dt>
                <dd className="font-semibold text-stone-900">
                  {unit.maxGuests} Guests
                </dd>

                <dt className="text-stone-500">Layout:</dt>
                <dd className="font-semibold text-stone-900">
                  {unit.bedrooms} Bed / {unit.bathrooms} Bath
                </dd>

                <dt className="text-stone-500">Bed Setup:</dt>
                <dd className="font-semibold text-stone-900">{unit.bedType}</dd>
              </dl>

              {unit.blockedDateRanges.length > 0 && (
                <div className="text-xs bg-amber-50 border border-amber-200 rounded p-2.5 text-amber-900">
                  <p className="font-semibold mb-1">Currently Reserved Dates:</p>
                  {unit.blockedDateRanges.map((range) => (
                    <p key={`${range.checkIn}-${range.checkOut}`}>
                      &bull; {range.checkIn} to {range.checkOut}
                    </p>
                  ))}
                </div>
              )}

              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={() => onProceedToBooking(unit)}
                  className="w-full bg-[#dfa974] hover:bg-[#c9925c] text-white font-semibold text-xs uppercase tracking-widest py-3.5 rounded transition shadow-sm cursor-pointer"
                >
                  Proceed to Booking &amp; Payment
                </button>

                <button
                  type="button"
                  onClick={handleBackHome}
                  className="w-full border border-stone-300 bg-white hover:bg-stone-100 text-stone-700 font-semibold text-xs uppercase tracking-widest py-2.5 rounded transition cursor-pointer"
                >
                  &larr; Back to Home
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}