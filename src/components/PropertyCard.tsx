'use client';

import React from 'react';
import { CurrencyCode, PropertyUnit } from '@/types/booking';
import { formatMoneyFromNGN } from '@/lib/pricing';

interface PropertyCardProps {
  unit: PropertyUnit;
  currency: CurrencyCode;
  onSelectUnit: (unit: PropertyUnit) => void;
}

export default function PropertyCard({
  unit,
  currency,
  onSelectUnit,
}: PropertyCardProps) {
  return (
    <div className="bg-white border border-stone-200 rounded-lg overflow-hidden shadow-sm hover:shadow-xl transition-all duration-300 flex flex-col">
      {/* Property Image */}
      <div className="relative h-64 bg-stone-200 overflow-hidden group">
        <img
          src={unit.heroImage}
          alt={unit.name}
          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
        />
        <span className="absolute top-4 left-4 bg-[#19191a]/85 text-white text-xs font-semibold uppercase tracking-wider px-3 py-1 rounded">
          {unit.category}
        </span>
        {unit.isInstantBook && (
          <span className="absolute top-4 right-4 bg-[#dfa974] text-white text-xs font-semibold px-2.5 py-1 rounded">
            Instant Book
          </span>
        )}
      </div>

      {/* Card Body (sona-master table spec style) */}
      <div className="p-6 flex-1 flex flex-col justify-between">
        <div>
          <div className="flex items-center justify-between text-xs text-stone-500 mb-1">
            <span>{unit.city}</span>
            <span className="font-semibold text-amber-600">
              ★ {unit.rating.toFixed(2)} ({unit.reviewCount} reviews)
            </span>
          </div>

          <h3 className="font-serif text-xl font-bold text-stone-900 mb-3">
            {unit.name}
          </h3>

          <div className="mb-4">
            <span className="text-2xl font-bold text-[#dfa974]">
              {formatMoneyFromNGN(unit.nightlyRateNGN, currency)}
            </span>
            <span className="text-sm text-stone-500"> / per night</span>
          </div>

          {/* Room Specifications */}
          <dl className="grid grid-cols-2 gap-y-2 text-sm border-t border-b border-stone-100 py-3 mb-4">
            <dt className="text-stone-500">Size:</dt>
            <dd className="text-stone-800 font-medium">{unit.sizeSqm} sqm</dd>

            <dt className="text-stone-500">Capacity:</dt>
            <dd className="text-stone-800 font-medium">
              Max {unit.maxGuests} Guests ({unit.bedrooms} Bed / {unit.bathrooms} Bath)
            </dd>

            <dt className="text-stone-500">Bed Setup:</dt>
            <dd className="text-stone-800 font-medium">{unit.bedType}</dd>

            <dt className="text-stone-500">Highlights:</dt>
            <dd className="text-stone-800 font-medium truncate">
              {unit.amenities.slice(0, 3).join(', ')}
            </dd>
          </dl>
        </div>

        <button
          type="button"
          onClick={() => onSelectUnit(unit)}
          className="w-full py-3 px-4 border-2 border-[#dfa974] text-stone-900 hover:bg-[#dfa974] hover:text-white font-semibold text-xs uppercase tracking-widest rounded transition"
        >
          View Details &amp; Book
        </button>
      </div>
    </div>
  );
}