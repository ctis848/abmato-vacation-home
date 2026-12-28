'use client';

import React, { useEffect } from 'react';
import type { StaffUser } from '@/types/booking';

export interface DuplicateAccountInfo {
  email: string;
  fullName?: string;
  conflictField?: 'email' | 'fullName';
  message?: string;
  existingUser?: Partial<StaffUser> | null;
}

interface DuplicateAccountDialogProps {
  open: boolean;
  info: DuplicateAccountInfo | null;
  onClose: () => void;
  onEditExisting?: (user: Partial<StaffUser>) => void;
  onUseDifferentEmail?: () => void;
}

export default function DuplicateAccountDialog({
  open,
  info,
  onClose,
  onEditExisting,
  onUseDifferentEmail,
}: DuplicateAccountDialogProps) {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open || !info) return null;

  const existing = info.existingUser;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="duplicate-account-title"
      aria-describedby="duplicate-account-desc"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-xl border border-amber-200 bg-white p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-amber-700">
              Account Already Exists
            </p>
            <h2
              id="duplicate-account-title"
              className="mt-1 text-lg font-bold text-neutral-900"
            >
              Duplicate Staff Account Detected
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="rounded-md px-2 py-1 text-sm font-medium text-neutral-500 hover:bg-neutral-100 hover:text-neutral-800"
          >
            ✕
          </button>
        </div>

        <p
          id="duplicate-account-desc"
          className="mt-3 text-sm leading-relaxed text-neutral-700"
        >
          {info.message ||
            `A staff account for ${info.email} is already registered in this tenant. Create a unique email or edit the existing profile instead.`}
        </p>

        <div className="mt-4 rounded-lg border border-neutral-200 bg-neutral-50 p-3 text-xs text-neutral-700 space-y-1">
          <div>
            <span className="font-semibold text-neutral-900">Email:</span>{' '}
            {existing?.email || info.email}
          </div>
          {(existing?.fullName || info.fullName) && (
            <div>
              <span className="font-semibold text-neutral-900">Name:</span>{' '}
              {existing?.fullName || info.fullName}
            </div>
          )}
          {existing?.role && (
            <div>
              <span className="font-semibold text-neutral-900">Role:</span>{' '}
              {existing.role}
            </div>
          )}
          {existing?.location && (
            <div>
              <span className="font-semibold text-neutral-900">Branch:</span>{' '}
              {existing.location}
            </div>
          )}
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
          {existing && onEditExisting && (
            <button
              type="button"
              onClick={() => {
                onEditExisting(existing);
                onClose();
              }}
              className="rounded-lg border border-neutral-300 bg-white px-3.5 py-2 text-xs font-semibold text-neutral-800 hover:bg-neutral-100"
            >
              Edit Existing Account
            </button>
          )}
          {onUseDifferentEmail && (
            <button
              type="button"
              onClick={() => {
                onUseDifferentEmail();
                onClose();
              }}
              className="rounded-lg bg-neutral-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-neutral-800"
            >
              Change Email
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-[#dfa974] px-3.5 py-2 text-xs font-semibold text-neutral-950 hover:opacity-90"
          >
            OK
          </button>
        </div>
      </div>
    </div>
  );
}