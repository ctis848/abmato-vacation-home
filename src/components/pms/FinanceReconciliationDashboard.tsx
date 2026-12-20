'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';

interface BookingLedgerRow {
  bookingId: number;
  bookingReference: string;
  unitId: string;
  status: string;
  displayCurrency: string;
  snapshotTotalMinor: number;
  chargesMinor: number;
  paymentsMinor: number;
  refundsMinor: number;
  netFolioMinor: number;
  gatewayPaidNGN: number;
  driftMinor: number;
}

interface LedgerSummaryResponse {
  generatedAt: string;
  totals: {
    bookingCount: number;
    driftedCount: number;
    snapshotTotalMinor: number;
    chargesMinor: number;
    paymentsMinor: number;
    refundsMinor: number;
    netFolioMinor: number;
    gatewayPaidNGN: number;
  };
  outbox: {
    pending: number;
    processing: number;
    failed: number;
    sent: number;
  };
  inventory: {
    activeHolds: number;
    expiredHolds: number;
    bookedNights: number;
  };
  bookings: BookingLedgerRow[];
}

function formatNGNFromMinor(minor: number): string {
  return new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: 'NGN',
    maximumFractionDigits: 0,
  }).format(Math.round(minor / 100));
}

export default function FinanceReconciliationDashboard() {
  const [data, setData] = useState<LedgerSummaryResponse | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [workerSecret, setWorkerSecret] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);
  const [actionMsg, setActionMsg] = useState<string>('');
  const [error, setError] = useState<string>('');

  const loadSummary = useCallback(async (filterValue: string) => {
    setLoading(true);
    setError('');
    try {
      const qs = filterValue
        ? `?status=${encodeURIComponent(filterValue)}&limit=50`
        : '?limit=50';
      const res = await fetch(`/api/pms/ledger-summary${qs}`, {
        cache: 'no-store',
      });
      const json = (await res.json()) as LedgerSummaryResponse & { error?: string };
      if (!res.ok) {
        setError(json.error || 'Failed to load ledger summary.');
        return;
      }
      setData(json);
    } catch {
      setError('Network error while loading ledger summary.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const qs = statusFilter
      ? `?status=${encodeURIComponent(statusFilter)}&limit=50`
      : '?limit=50';

    queueMicrotask(() => {
      if (cancelled) return;
      setLoading(true);
      setError('');
      void fetch(`/api/pms/ledger-summary${qs}`, { cache: 'no-store' })
        .then(async (res) => {
          const json = (await res.json()) as LedgerSummaryResponse & { error?: string };
          if (cancelled) return;
          if (!res.ok) {
            setError(json.error || 'Failed to load ledger summary.');
            return;
          }
          setData(json);
        })
        .catch(() => {
          if (!cancelled) setError('Network error while loading ledger summary.');
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    });

    return () => {
      cancelled = true;
    };
  }, [statusFilter]);

  async function runWorkerAction(endpoint: '/api/pms/reconcile' | '/api/pms/outbox/dispatch') {
    setActionMsg('');
    setError('');
    if (!workerSecret.trim()) {
      setError('Enter the worker secret to run reconciliation or outbox dispatch.');
      return;
    }

    try {
      const payload =
        endpoint === '/api/pms/reconcile'
          ? { limit: 100, dryRun: false }
          : { limit: 50, maxAttempts: 5 };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-worker-secret': workerSecret.trim(),
        },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as Record<string, unknown>;
      if (!res.ok) {
        setError(String(json.error || `Worker action failed (${res.status}).`));
        return;
      }

      if (endpoint === '/api/pms/reconcile') {
        setActionMsg(
          `Reconciled: expired ${json.expiredBookings ?? 0} hold(s), flagged ${json.driftedBookings ?? 0} drift row(s).`
        );
      } else {
        setActionMsg(
          `Outbox drained: claimed ${json.claimed ?? 0}, sent ${json.sent ?? 0}, failed ${json.failed ?? 0}.`
        );
      }
      await loadSummary(statusFilter);
    } catch {
      setError('Network error while running worker action.');
    }
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Abmato PMS Finance &amp; Reconciliation
          </h1>
          <p className="text-sm text-neutral-500">
            Live folio balances, inventory holds, outbox queue health, and drift checks.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/admin"
            className="rounded-md border px-3 py-2 text-sm font-medium hover:bg-neutral-50"
          >
            Admin Login
          </Link>

          <Link
            href="/"
            className="rounded-md border px-3 py-2 text-sm font-medium hover:bg-neutral-50"
          >
            Home
          </Link>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-md border px-3 py-2 text-sm"
            aria-label="Filter bookings by status"
          >
            <option value="">All statuses</option>
            <option value="PENDING_HOLD">PENDING_HOLD</option>
            <option value="CONFIRMED">CONFIRMED</option>
            <option value="COMPLETED">COMPLETED</option>
            <option value="CANCELLED">CANCELLED</option>
          </select>

          <input
            type="password"
            value={workerSecret}
            onChange={(e) => setWorkerSecret(e.target.value)}
            placeholder="Worker secret"
            className="rounded-md border px-3 py-2 text-sm"
          />

          <button
            type="button"
            onClick={() => void runWorkerAction('/api/pms/reconcile')}
            className="rounded-md bg-neutral-900 px-3 py-2 text-sm font-medium text-white hover:bg-neutral-800"
          >
            Run Reconcile
          </button>

          <button
            type="button"
            onClick={() => void runWorkerAction('/api/pms/outbox/dispatch')}
            className="rounded-md border px-3 py-2 text-sm font-medium hover:bg-neutral-50"
          >
            Dispatch Outbox
          </button>
        </div>
      </div>

      {error ? (
        <div className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800">
          {error}
        </div>
      ) : null}

      {actionMsg ? (
        <div className="rounded-md border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-800">
          {actionMsg}
        </div>
      ) : null}

      {data ? (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border p-4">
              <div className="text-xs uppercase text-neutral-500">Snapshot Revenue</div>
              <div className="mt-1 text-xl font-semibold">
                {formatNGNFromMinor(data.totals.snapshotTotalMinor)}
              </div>
              <div className="mt-1 text-xs text-neutral-500">
                Gateway paid: ₦{Number(data.totals.gatewayPaidNGN).toLocaleString('en-NG')}
              </div>
            </div>

            <div className="rounded-lg border p-4">
              <div className="text-xs uppercase text-neutral-500">Net Folio Balance</div>
              <div className="mt-1 text-xl font-semibold">
                {formatNGNFromMinor(data.totals.netFolioMinor)}
              </div>
              <div className="mt-1 text-xs text-neutral-500">
                Drifted rows: {data.totals.driftedCount}
              </div>
            </div>

            <div className="rounded-lg border p-4">
              <div className="text-xs uppercase text-neutral-500">Inventory Calendar</div>
              <div className="mt-1 text-xl font-semibold">
                {data.inventory.bookedNights} booked
              </div>
              <div className="mt-1 text-xs text-neutral-500">
                Active holds: {data.inventory.activeHolds} · Expired: {data.inventory.expiredHolds}
              </div>
            </div>

            <div className="rounded-lg border p-4">
              <div className="text-xs uppercase text-neutral-500">Outbox Queue</div>
              <div className="mt-1 text-xl font-semibold">
                {data.outbox.pending} pending
              </div>
              <div className="mt-1 text-xs text-neutral-500">
                Sent: {data.outbox.sent} · Failed: {data.outbox.failed}
              </div>
            </div>
          </div>

          <div className="overflow-x-auto rounded-lg border">
            <table className="min-w-full divide-y text-sm">
              <thead className="bg-neutral-50 text-left text-xs uppercase text-neutral-500">
                <tr>
                  <th className="px-4 py-3">Reference</th>
                  <th className="px-4 py-3">Unit</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Snapshot</th>
                  <th className="px-4 py-3 text-right">Charges</th>
                  <th className="px-4 py-3 text-right">Payments</th>
                  <th className="px-4 py-3 text-right">Refunds</th>
                  <th className="px-4 py-3 text-right">Net Folio</th>
                  <th className="px-4 py-3 text-right">Drift</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {data.bookings.map((row) => (
                  <tr
                    key={row.bookingId}
                    className={row.driftMinor !== 0 ? 'bg-amber-50/60' : ''}
                  >
                    <td className="px-4 py-3 font-medium">{row.bookingReference}</td>
                    <td className="px-4 py-3">{row.unitId}</td>
                    <td className="px-4 py-3">{row.status}</td>
                    <td className="px-4 py-3 text-right">
                      {formatNGNFromMinor(row.snapshotTotalMinor)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {formatNGNFromMinor(row.chargesMinor)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {formatNGNFromMinor(row.paymentsMinor)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {formatNGNFromMinor(row.refundsMinor)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {formatNGNFromMinor(row.netFolioMinor)}
                    </td>
                    <td
                      className={`px-4 py-3 text-right font-medium ${
                        row.driftMinor !== 0 ? 'text-red-700' : 'text-emerald-700'
                      }`}
                    >
                      {formatNGNFromMinor(row.driftMinor)}
                    </td>
                  </tr>
                ))}
                {data.bookings.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-6 text-center text-neutral-500">
                      No bookings match the selected filter.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </>
      ) : loading ? (
        <div className="rounded-lg border p-6 text-sm text-neutral-500">
          Loading PMS ledger summary…
        </div>
      ) : null}
    </div>
  );
}