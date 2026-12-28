'use client';

import React, { useCallback, useEffect, useState } from 'react';
import type {
  SubscriptionPlan,
  SubscriptionStatus,
  TenantSubscriptionRecord,
} from '@/app/api/tenants/subscriptions/route';

export default function PropertySubscriptionManager() {
  const [subscriptions, setSubscriptions] = useState<TenantSubscriptionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [propertyName, setPropertyName] = useState('');
  const [tenantId, setTenantId] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [plan, setPlan] = useState<SubscriptionPlan>('STARTER');
  const [status, setStatus] = useState<SubscriptionStatus>('ACTIVE');
  const [primaryCurrency, setPrimaryCurrency] = useState<'NGN' | 'USD' | 'EUR' | 'GBP'>('NGN');
  const [branchesText, setBranchesText] = useState('Main Wing, Annex');
  const [billingDays, setBillingDays] = useState('30');
  const [ownerFullName, setOwnerFullName] = useState('');
  const [ownerEmail, setOwnerEmail] = useState('');
  const [ownerPassword, setOwnerPassword] = useState('');

  const loadSubscriptions = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/tenants/subscriptions', {
        cache: 'no-store',
        credentials: 'include',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Could not load subscriptions.');
        return;
      }
      if (Array.isArray(data.subscriptions)) {
        setSubscriptions(data.subscriptions);
      }
    } catch {
      setError('Network error while loading subscriptions.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSubscriptions();
  }, [loadSubscriptions]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setNotice(null);
    setError(null);

    const branches = branchesText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    try {
      const res = await fetch('/api/tenants/subscriptions', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          propertyName: propertyName.trim(),
          tenantId: tenantId.trim() || undefined,
          contactEmail: contactEmail.trim().toLowerCase(),
          plan,
          status,
          primaryCurrency,
          branches,
          billingDays: Number(billingDays) || 30,
          ownerFullName: ownerFullName.trim() || undefined,
          ownerEmail: ownerEmail.trim().toLowerCase() || undefined,
          ownerPassword: ownerPassword || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Failed to register subscription.');
        return;
      }
      setNotice(data.message || 'Property subscription registered.');
      setPropertyName('');
      setTenantId('');
      setContactEmail('');
      setOwnerFullName('');
      setOwnerEmail('');
      setOwnerPassword('');
      await loadSubscriptions();
    } catch {
      setError('Network error while saving subscription.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <form
        onSubmit={handleSubmit}
        className="bg-white border rounded-xl p-5 space-y-4"
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="font-serif text-lg font-bold">
              Register New Hotel / Vacation Home Subscription
            </h2>
            <p className="text-xs text-stone-500">
              Provisions an isolated tenant ID, billing plan, branches, and optional initial admin account.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadSubscriptions()}
            className="border rounded px-3 py-1.5 text-xs font-semibold cursor-pointer"
          >
            Reload
          </button>
        </div>

        {error ? (
          <p className="text-xs font-semibold text-rose-800 bg-rose-50 border border-rose-200 rounded p-2.5">
            {error}
          </p>
        ) : null}
        {notice ? (
          <p className="text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded p-2.5">
            {notice}
          </p>
        ) : null}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <input
            type="text"
            value={propertyName}
            onChange={(e) => setPropertyName(e.target.value)}
            placeholder="Property / Hotel Name"
            required
            className="border rounded px-3 py-2 text-sm"
          />
          <input
            type="text"
            value={tenantId}
            onChange={(e) => setTenantId(e.target.value)}
            placeholder="Tenant ID (optional, e.g. ten_lagos_suites)"
            className="border rounded px-3 py-2 text-sm"
          />
          <input
            type="email"
            value={contactEmail}
            onChange={(e) => setContactEmail(e.target.value)}
            placeholder="Owner / Billing Email"
            required
            className="border rounded px-3 py-2 text-sm"
          />
          <select
            value={plan}
            onChange={(e) => setPlan(e.target.value as SubscriptionPlan)}
            className="border rounded px-3 py-2 text-sm"
          >
            <option value="STARTER">STARTER</option>
            <option value="GROWTH">GROWTH</option>
            <option value="ENTERPRISE">ENTERPRISE</option>
          </select>
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value as SubscriptionStatus)}
            className="border rounded px-3 py-2 text-sm"
          >
            <option value="ACTIVE">ACTIVE</option>
            <option value="TRIAL">TRIAL</option>
            <option value="SUSPENDED">SUSPENDED</option>
          </select>
          <select
            value={primaryCurrency}
            onChange={(e) =>
              setPrimaryCurrency(e.target.value as 'NGN' | 'USD' | 'EUR' | 'GBP')
            }
            className="border rounded px-3 py-2 text-sm"
          >
            <option value="NGN">NGN</option>
            <option value="USD">USD</option>
            <option value="EUR">EUR</option>
            <option value="GBP">GBP</option>
          </select>
          <input
            type="text"
            value={branchesText}
            onChange={(e) => setBranchesText(e.target.value)}
            placeholder="Branches (comma-separated)"
            className="border rounded px-3 py-2 text-sm sm:col-span-2"
          />
          <input
            type="number"
            min={7}
            value={billingDays}
            onChange={(e) => setBillingDays(e.target.value)}
            placeholder="Billing days"
            className="border rounded px-3 py-2 text-sm"
          />
        </div>

        <div className="border-t pt-3 grid grid-cols-1 sm:grid-cols-3 gap-3">
          <input
            type="text"
            value={ownerFullName}
            onChange={(e) => setOwnerFullName(e.target.value)}
            placeholder="Initial Admin Name (optional)"
            className="border rounded px-3 py-2 text-sm"
          />
          <input
            type="email"
            value={ownerEmail}
            onChange={(e) => setOwnerEmail(e.target.value)}
            placeholder="Initial Admin Email (optional)"
            className="border rounded px-3 py-2 text-sm"
          />
          <input
            type="password"
            value={ownerPassword}
            onChange={(e) => setOwnerPassword(e.target.value)}
            placeholder="Initial Admin Password (8+ chars)"
            className="border rounded px-3 py-2 text-sm"
          />
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="bg-[#19191a] text-white text-xs font-semibold uppercase px-5 py-2.5 rounded cursor-pointer disabled:opacity-50"
        >
          {submitting ? 'Provisioning...' : 'Register Subscription'}
        </button>
      </form>

      <div className="bg-white border rounded-xl overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="bg-stone-100 text-xs uppercase">
            <tr>
              <th className="py-3 px-4">Tenant ID</th>
              <th className="py-3 px-4">Property</th>
              <th className="py-3 px-4">Plan</th>
              <th className="py-3 px-4">Status</th>
              <th className="py-3 px-4">Currency</th>
              <th className="py-3 px-4">Branches</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {loading ? (
              <tr>
                <td colSpan={6} className="py-4 px-4 text-xs text-stone-500">
                  Loading subscriptions...
                </td>
              </tr>
            ) : subscriptions.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-4 px-4 text-xs text-stone-500">
                  No subscriptions recorded yet.
                </td>
              </tr>
            ) : (
              subscriptions.map((sub) => (
                <tr key={sub.tenantId}>
                  <td className="py-3 px-4 font-mono text-xs font-bold">{sub.tenantId}</td>
                  <td className="py-3 px-4">
                    <p className="font-semibold">{sub.propertyName}</p>
                    <p className="text-xs text-stone-500">{sub.contactEmail}</p>
                  </td>
                  <td className="py-3 px-4 text-xs font-semibold">{sub.plan}</td>
                  <td className="py-3 px-4 text-xs font-bold">{sub.status}</td>
                  <td className="py-3 px-4 text-xs">{sub.primaryCurrency}</td>
                  <td className="py-3 px-4 text-xs">{sub.branches.join(', ') || '—'}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}