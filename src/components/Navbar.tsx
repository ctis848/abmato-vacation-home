'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { CurrencyCode } from '@/types/booking';

interface NavbarProps {
  currency: CurrencyCode;
  onCurrencyChange: (currency: CurrencyCode) => void;
  bookingCount: number;
  onOpenBookingsModal: () => void;
}

const CURRENCIES: Array<{ code: CurrencyCode; label: string }> = [
  { code: 'NGN', label: 'NGN (₦)' },
  { code: 'USD', label: 'USD ($)' },
  { code: 'EUR', label: 'EUR (€)' },
  { code: 'GBP', label: 'GBP (£)' },
];

export default function Navbar({
  currency,
  onCurrencyChange,
  bookingCount,
  onOpenBookingsModal,
}: NavbarProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const handleHomeClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (typeof window !== 'undefined' && window.location.pathname === '/') {
      e.preventDefault();
      if (window.location.hash) {
        window.history.replaceState(null, '', '/');
      }
      const topEl = document.getElementById('top');
      if (topEl) {
        topEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    }
    setMobileMenuOpen(false);
  };

  return (
    <header className="sticky top-0 z-40 w-full bg-white/95 backdrop-blur border-b border-stone-200 shadow-xs">
      {/* Top utility bar */}
      <div className="bg-[#19191a] text-stone-300 text-xs">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-9 flex items-center justify-between">
          <div className="flex items-center gap-4 truncate">
            <span className="hidden sm:inline">
              Abuja: 09160914077 &bull; 09048659724
            </span>
            <span className="hidden md:inline text-stone-500">|</span>
            <span className="truncate">www.abmatos.com</span>
          </div>

          <div className="flex items-center gap-3">
            <label htmlFor="currency-select" className="sr-only">
              Display Currency
            </label>
            <select
              id="currency-select"
              value={currency}
              onChange={(e) => onCurrencyChange(e.target.value as CurrencyCode)}
              className="bg-stone-800 text-white border border-stone-700 rounded px-2 py-0.5 text-xs font-medium focus:outline-none focus:border-[#dfa974]"
            >
              {CURRENCIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={onOpenBookingsModal}
              className="bg-[#dfa974] hover:bg-[#c9925c] text-white font-semibold px-2.5 py-0.5 rounded text-xs transition"
            >
              My Bookings ({bookingCount})
            </button>
          </div>
        </div>
      </div>

      {/* Main navigation bar */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
        <Link href="/" onClick={handleHomeClick} className="flex items-center gap-2.5 group">
          <span className="font-serif text-2xl font-bold tracking-tight text-stone-900">
            Abmato<span className="text-[#dfa974]">.</span>
          </span>
          <span className="hidden sm:inline-block text-[11px] uppercase tracking-[0.2em] text-stone-500 border-l border-stone-300 pl-2.5">
            Vacation Home
          </span>
        </Link>

        <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-stone-700">
          <Link href="/" onClick={handleHomeClick} className="hover:text-[#dfa974] transition">
            Home
          </Link>
          <Link href="/#rooms" className="hover:text-[#dfa974] transition">
            Rooms
          </Link>
          <Link href="/#menu-chart" className="hover:text-[#dfa974] transition">
            Menu Chart
          </Link>
          <Link href="/#services" className="hover:text-[#dfa974] transition">
            Services
          </Link>
          <Link href="/#about" className="hover:text-[#dfa974] transition">
            About Us
          </Link>
          <Link
            href="/admin"
            className="text-[#dfa974] hover:text-[#c9925c] font-semibold transition"
          >
            Admin
          </Link>
        </nav>

        <div className="hidden md:flex items-center gap-3">
          <Link
            href="/#rooms"
            className="bg-[#dfa974] hover:bg-[#c9925c] text-white text-xs font-semibold uppercase tracking-wider px-4 py-2.5 rounded transition shadow-xs"
          >
            Book Stay
          </Link>
        </div>

        <button
          type="button"
          onClick={() => setMobileMenuOpen((prev) => !prev)}
          className="md:hidden p-2 rounded text-stone-700 hover:bg-stone-100"
          aria-label="Toggle Menu"
        >
          <svg
            className="w-6 h-6"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            {mobileMenuOpen ? (
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M6 18L18 6M6 6l12 12"
              />
            ) : (
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M4 6h16M4 12h16M4 18h16"
              />
            )}
          </svg>
        </button>
      </div>

      {/* Mobile drawer */}
      {mobileMenuOpen && (
        <div className="md:hidden bg-white border-t border-stone-200 px-4 py-4 space-y-3 text-sm font-medium text-stone-800">
          <Link
            href="/"
            onClick={handleHomeClick}
            className="block py-1 hover:text-[#dfa974]"
          >
            Home
          </Link>
          <Link
            href="/#rooms"
            onClick={() => setMobileMenuOpen(false)}
            className="block py-1 hover:text-[#dfa974]"
          >
            Rooms
          </Link>
          <Link
            href="/#menu-chart"
            onClick={() => setMobileMenuOpen(false)}
            className="block py-1 hover:text-[#dfa974]"
          >
            Menu Chart
          </Link>
          <Link
            href="/#services"
            onClick={() => setMobileMenuOpen(false)}
            className="block py-1 hover:text-[#dfa974]"
          >
            Services
          </Link>
          <Link
            href="/#about"
            onClick={() => setMobileMenuOpen(false)}
            className="block py-1 hover:text-[#dfa974]"
          >
            About Us
          </Link>
          <Link
            href="/admin"
            onClick={() => setMobileMenuOpen(false)}
            className="block py-1 text-[#dfa974] font-semibold"
          >
            Admin
          </Link>
        </div>
      )}
    </header>
  );
}