'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CurrencyCode, PropertyUnit } from '@/types/booking';
import { formatMoneyFromNGN } from '@/lib/pricing';

interface PropertyDetailModalProps {
  unit: PropertyUnit | null;
  currency: CurrencyCode;
  onClose: () => void;
  onBackHome?: () => void;
  onProceedToBooking: (unit: PropertyUnit) => void;
}

interface DragOffset {
  x: number;
  y: number;
}

const ABUJA_FULL_ADDRESS =
  'Plot A295, LLala Comfort Crescent, Kuchako Layout, Cadastral Zone L15, along Pegi Road, Kuje Area Council, Abuja.';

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

function isAbmatoUnit(unit: PropertyUnit): boolean {
  const meta = `${unit.id ?? ''} ${unit.propertyId ?? ''} ${unit.apartmentName ?? ''} ${unit.name ?? ''} ${unit.unitCode ?? ''}`.toLowerCase();
  return meta.includes('abmato') || meta.startsWith('abm-');
}

function isAbmatoLagosCanadaOrAmerican(unit: PropertyUnit): boolean {
  const unitMeta = `${unit.id ?? ''} ${unit.propertyId ?? ''} ${unit.apartmentName ?? ''} ${unit.name ?? ''} ${unit.unitCode ?? ''}`.toLowerCase();
  const isLagosLocation =
    String(unit.location ?? '').toLowerCase() === 'lagos' ||
    String(unit.city ?? '').toLowerCase().includes('lagos') ||
    unitMeta.includes('los');
  const isCanadaOrAmerican =
    unitMeta.includes('canada') || unitMeta.includes('american');

  return isAbmatoUnit(unit) && isLagosLocation && isCanadaOrAmerican;
}

function getEffectiveCategoryLabel(unit: PropertyUnit): string {
  const raw = String(unit.category ?? '');
  if (raw === 'Penthouse Apartment' || raw === 'Vacation Apartment') {
    return '2-Bed Apartment';
  }
  return raw;
}

function getEffectiveAmenities(unit: PropertyUnit): string[] {
  const base = Array.isArray(unit.amenities) ? [...unit.amenities] : [];

  if (unit.location === 'Abuja') {
    const label = `${unit.name} ${unit.apartmentName ?? ''}`.toLowerCase();
    const isAbujaApartment =
      getEffectiveCategoryLabel(unit) === '2-Bed Apartment' ||
      label.includes('apartment') ||
      /lagos|port\s*harcourt|gombe|niger|minna/.test(label);

    if (isAbujaApartment) {
      for (const item of ABUJA_AMENITIES) {
        if (!base.some((a) => a.toLowerCase() === item.toLowerCase())) {
          base.push(item);
        }
      }
    }
  }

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
  const [dragOffset, setDragOffset] = useState<DragOffset>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState<boolean>(false);

  const dragSessionRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);

  useEffect(() => {
    setActiveImageIndex(0);
    setDragOffset({ x: 0, y: 0 });
    setIsDragging(false);
    dragSessionRef.current = null;
  }, [unit?.id]);

  const displayedAmenities = useMemo(
    () => (unit ? getEffectiveAmenities(unit) : []),
    [unit]
  );

  if (!unit) return null;

  const displayCategory = getEffectiveCategoryLabel(unit);
  const displayName = (unit.name ?? '').replace(/\bMinna\b/gi, 'Niger');
  const displayDescription = (unit.description ?? '').replace(
    /\bMinna\b/gi,
    'Niger'
  );
  const isAbuja = unit.location === 'Abuja';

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

  const handleDragPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, a, input, select, textarea')) return;

    e.currentTarget.setPointerCapture(e.pointerId);
    dragSessionRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: dragOffset.x,
      originY: dragOffset.y,
    };
    setIsDragging(true);
  };

  const handleDragPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== e.pointerId) return;

    const dx = e.clientX - session.startX;
    const dy = e.clientY - session.startY;
    const maxX = Math.max(140, window.innerWidth * 0.45);
    const maxY = Math.max(140, window.innerHeight * 0.55);

    const nextX = Math.max(-maxX, Math.min(maxX, session.originX + dx));
    const nextY = Math.max(-maxY, Math.min(maxY, session.originY + dy));
    setDragOffset({ x: nextX, y: nextY });
  };

  const finishDrag = (e: React.PointerEvent<HTMLElement>) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragSessionRef.current = null;
    setIsDragging(false);
  };

  const hasMoved = dragOffset.x !== 0 || dragOffset.y !== 0;

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
      <div
        style={{
          transform: `translate3d(${dragOffset.x}px, ${dragOffset.y}px, 0)`,
        }}
        className="relative bg-white rounded-xl max-w-4xl w-full shadow-2xl border border-stone-200 overflow-hidden my-6 sm:my-8 select-none"
      >
        {/* Left & Right Side Drag Rails (for mobile & desktop hold-and-drag) */}
        <div
          onPointerDown={handleDragPointerDown}
          onPointerMove={handleDragPointerMove}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
          title="Hold and drag horizontally or down"
          aria-hidden="true"
          className={`hidden sm:block sm:w-3.5 absolute top-16 bottom-0 left-0 z-20 touch-none transition-colors ${
            isDragging
              ? 'cursor-grabbing bg-[#dfa974]/35'
              : 'cursor-grab hover:bg-[#dfa974]/20'
          }`}
        />
        <div
          onPointerDown={handleDragPointerDown}
          onPointerMove={handleDragPointerMove}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
          title="Hold and drag horizontally or down"
          aria-hidden="true"
          className={`hidden sm:block sm:w-3.5 absolute top-16 bottom-0 right-0 z-20 touch-none transition-colors ${
            isDragging
              ? 'cursor-grabbing bg-[#dfa974]/35'
              : 'cursor-grab hover:bg-[#dfa974]/20'
          }`}
        />

        {/* Draggable Top Bar */}
        <div
          onPointerDown={handleDragPointerDown}
          onPointerMove={handleDragPointerMove}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
          title="Hold and drag to move modal"
          className={`bg-[#19191a] text-white px-4 sm:px-6 py-3.5 sm:py-4 flex items-center justify-between gap-3 touch-none ${
            isDragging ? 'cursor-grabbing' : 'cursor-grab'
          }`}
        >
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="inline-block w-8 h-1 rounded-full bg-white/35 sm:hidden" />
              <span className="text-[11px] uppercase tracking-[0.2em] text-[#dfa974] font-semibold">
                {displayCategory} &bull; {unit.unitCode}
              </span>
            </div>
            <h2 className="font-serif text-lg sm:text-2xl font-bold truncate">
              {displayName}
            </h2>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {hasMoved && (
              <button
                type="button"
                onClick={() => setDragOffset({ x: 0, y: 0 })}
                className="text-[11px] font-semibold uppercase tracking-wider px-2.5 py-1.5 rounded border border-white/20 text-stone-300 hover:border-[#dfa974] hover:text-[#dfa974] transition cursor-pointer"
              >
                Center
              </button>
            )}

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

        {/* Mobile Edge Drag Strip (below header so users can grab the side on phones) */}
        <div className="relative flex sm:hidden">
          <div
            onPointerDown={handleDragPointerDown}
            onPointerMove={handleDragPointerMove}
            onPointerUp={finishDrag}
            onPointerCancel={finishDrag}
            aria-label="Drag modal from left edge"
            className={`w-4 shrink-0 bg-stone-100 border-r border-stone-200 touch-none flex items-center justify-center ${
              isDragging ? 'bg-[#dfa974]/35' : ''
            }`}
          >
            <span className="w-1 h-10 rounded-full bg-stone-400" />
          </div>

          <div className="flex-1 min-w-0 p-4 space-y-5 select-text">
            {/* Main Gallery Image & Thumbnails */}
            <div className="space-y-3">
              <div className="relative h-60 bg-stone-200 rounded-xl overflow-hidden">
                <img
                  src={currentImage}
                  alt={`${displayName} view ${activeImageIndex + 1}`}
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
                        className={`relative h-14 w-20 rounded-lg overflow-hidden border-2 shrink-0 transition cursor-pointer ${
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

            <div className="space-y-4">
              <div>
                <h3 className="font-serif text-lg font-bold text-stone-900 mb-1.5">
                  About This Residence
                </h3>
                <p className="text-sm text-stone-600 leading-relaxed">
                  {displayDescription}
                </p>
                {isAbuja && (
                  <p className="text-xs text-stone-700 bg-stone-50 border border-stone-200 rounded-lg p-3 mt-2.5">
                    <strong>Abuja Address:</strong> {ABUJA_FULL_ADDRESS}
                  </p>
                )}
              </div>

              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-stone-500 mb-2">
                  Signature Highlights
                </h4>
                <div className="flex flex-wrap gap-2">
                  {unit.highlights.map((item) => {
                    const cleanItem = item.replace(/\bMinna\b/gi, 'Niger');
                    return (
                      <span
                        key={item}
                        className="bg-amber-50 border border-amber-200 text-stone-800 text-xs font-medium px-3 py-1 rounded-full"
                      >
                        &#10003; {cleanItem}
                      </span>
                    );
                  })}
                </div>
              </div>

              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-stone-500 mb-2">
                  Included Amenities
                </h4>
                <ul className="grid grid-cols-2 gap-2 text-sm text-stone-700">
                  {displayedAmenities.map((amenity) => (
                    <li key={amenity} className="flex items-center gap-2">
                      <span className="text-[#dfa974] font-bold">&bull;</span>
                      <span>{amenity}</span>
                    </li>
                  ))}
                </ul>
              </div>

              {isAbuja && (
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wider text-stone-500 mb-2">
                    Perfect For
                  </h4>
                  <ul className="grid grid-cols-1 gap-1.5 text-sm text-stone-700">
                    {ABUJA_PERFECT_FOR.map((audience) => (
                      <li key={audience} className="flex items-center gap-2">
                        <span className="text-[#dfa974] font-bold">
                          &#10003;
                        </span>
                        <span>{audience}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="bg-stone-50 border border-stone-200 rounded-xl p-4 space-y-3.5">
                <div>
                  <span className="text-xl font-bold text-[#dfa974]">
                    {formatMoneyFromNGN(unit.nightlyRateNGN, currency)}
                  </span>
                  <span className="text-xs text-stone-500"> / per night</span>
                  <p className="text-xs text-stone-500 mt-1">
                    Cleaning fee:{' '}
                    {formatMoneyFromNGN(unit.cleaningFeeNGN, currency)} &bull;{' '}
                    {Math.round(unit.serviceFeeRate * 100)}% service fee
                  </p>
                </div>

                <dl className="grid grid-cols-2 gap-y-2 text-xs border-t border-b border-stone-200 py-3">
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
                  <dd className="font-semibold text-stone-900">
                    {unit.bedType}
                  </dd>
                </dl>

                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={() => onProceedToBooking(unit)}
                    className="w-full bg-[#dfa974] hover:bg-[#c9925c] text-white font-semibold text-xs uppercase tracking-widest py-3 rounded transition shadow-sm cursor-pointer"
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

          <div
            onPointerDown={handleDragPointerDown}
            onPointerMove={handleDragPointerMove}
            onPointerUp={finishDrag}
            onPointerCancel={finishDrag}
            aria-label="Drag modal from right edge"
            className={`w-4 shrink-0 bg-stone-100 border-l border-stone-200 touch-none flex items-center justify-center ${
              isDragging ? 'bg-[#dfa974]/35' : ''
            }`}
          >
            <span className="w-1 h-10 rounded-full bg-stone-400" />
          </div>
        </div>

        {/* Desktop / Tablet Layout */}
        <div className="hidden sm:block p-6 sm:p-8 space-y-6 select-text">
          {/* Main Gallery Image & Thumbnails */}
          <div className="space-y-3">
            <div className="relative h-72 sm:h-96 bg-stone-200 rounded-xl overflow-hidden">
              <img
                src={currentImage}
                alt={`${displayName} view ${activeImageIndex + 1}`}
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
                  {displayDescription}
                </p>
                {isAbuja && (
                  <p className="text-xs text-stone-700 bg-stone-50 border border-stone-200 rounded-lg p-3 mt-3">
                    <strong>Abuja Address:</strong> {ABUJA_FULL_ADDRESS}
                  </p>
                )}
              </div>

              {/* Key Highlights */}
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-stone-500 mb-2.5">
                  Signature Highlights
                </h4>
                <div className="flex flex-wrap gap-2">
                  {unit.highlights.map((item) => {
                    const cleanItem = item.replace(/\bMinna\b/gi, 'Niger');
                    return (
                      <span
                        key={item}
                        className="bg-amber-50 border border-amber-200 text-stone-800 text-xs font-medium px-3 py-1 rounded-full"
                      >
                        &#10003; {cleanItem}
                      </span>
                    );
                  })}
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

              {isAbuja && (
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wider text-stone-500 mb-2.5">
                    Perfect For
                  </h4>
                  <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm text-stone-700">
                    {ABUJA_PERFECT_FOR.map((audience) => (
                      <li key={audience} className="flex items-center gap-2">
                        <span className="text-[#dfa974] font-bold">
                          &#10003;
                        </span>
                        <span>{audience}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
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