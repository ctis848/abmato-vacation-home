import crypto from 'node:crypto';
import type { RowDataPacket } from 'mysql2/promise';
import { NextRequest, NextResponse } from 'next/server';
import { createMySqlConnection } from '@/lib/db';
import type { PlanCode, TenantStatus } from '@/lib/tenant-context';

type BillingProvider = 'FLUTTERWAVE' | 'PAYSTACK' | 'STRIPE' | 'MANUAL_INVOICE';

interface WebhookEnvelope {
  eventId?: string;
  event?: string;
  eventType?: string;
  provider?: BillingProvider;
  tenantId?: string;
  tenantSlug?: string;
  planCode?: PlanCode;
  externalSubscriptionId?: string;
  periodEndIso?: string;
  status?: 'PAID' | 'ACTIVE' | 'PAST_DUE' | 'CANCELED' | 'SUSPENDED';
  data?: {
    id?: string | number;
    tx_ref?: string;
    status?: string;
    currency?: string;
    amount?: number;
    meta?: {
      tenantId?: string;
      tenant_id?: string;
      tenantSlug?: string;
      tenant_slug?: string;
      planCode?: PlanCode;
      plan_code?: PlanCode;
    };
    customer?: {
      email?: string;
    };
  };
}

interface TenantLookupRow extends RowDataPacket {
  id: string;
  slug: string;
}

interface ExistingEventRow extends RowDataPacket {
  id: string;
  processed_at: Date | string | null;
}

const PLAN_ENTITLEMENTS: Record<
  PlanCode,
  { maxUnits: number; maxBranches: number; maxStaffSeats: number }
> = {
  STARTER: { maxUnits: 25, maxBranches: 1, maxStaffSeats: 10 },
  PRO: { maxUnits: 120, maxBranches: 5, maxStaffSeats: 40 },
  ENTERPRISE: { maxUnits: 500, maxBranches: 25, maxStaffSeats: 250 },
  LICENSE_SELF_HOSTED: { maxUnits: 9999, maxBranches: 100, maxStaffSeats: 1000 },
};

const VALID_PLANS = new Set<PlanCode>([
  'STARTER',
  'PRO',
  'ENTERPRISE',
  'LICENSE_SELF_HOSTED',
]);

const VALID_PROVIDERS = new Set<BillingProvider>([
  'FLUTTERWAVE',
  'PAYSTACK',
  'STRIPE',
  'MANUAL_INVOICE',
]);

function timingSafeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifyFlutterwaveSignature(request: NextRequest): boolean {
  const expectedHash = process.env.FLUTTERWAVE_WEBHOOK_HASH?.trim();
  if (!expectedHash) {
    return process.env.NODE_ENV !== 'production';
  }
  const receivedHash = request.headers.get('verif-hash')?.trim() || '';
  if (!receivedHash) return false;
  return timingSafeEqualString(receivedHash, expectedHash);
}

function mapEventToTenantState(
  eventName: string,
  dataStatus?: string,
  explicitStatus?: WebhookEnvelope['status']
): { tenantStatus: TenantStatus; grantEntitlement: boolean } {
  const normalizedEvent = eventName.toLowerCase();
  const normalizedDataStatus = (dataStatus || '').toLowerCase();

  if (
    normalizedEvent.includes('cancel') ||
    normalizedDataStatus.includes('cancel') ||
    explicitStatus === 'CANCELED'
  ) {
    return { tenantStatus: 'CANCELED', grantEntitlement: false };
  }

  if (
    normalizedEvent.includes('suspend') ||
    normalizedDataStatus.includes('suspend') ||
    explicitStatus === 'SUSPENDED'
  ) {
    return { tenantStatus: 'SUSPENDED', grantEntitlement: false };
  }

  if (
    normalizedEvent.includes('failed') ||
    normalizedEvent.includes('past_due') ||
    normalizedEvent.includes('expired') ||
    normalizedDataStatus.includes('fail') ||
    normalizedDataStatus.includes('expire') ||
    explicitStatus === 'PAST_DUE'
  ) {
    return { tenantStatus: 'PAST_DUE', grantEntitlement: false };
  }

  return { tenantStatus: 'ACTIVE', grantEntitlement: true };
}

export async function POST(request: NextRequest) {
  if (!verifyFlutterwaveSignature(request)) {
    return NextResponse.json(
      { error: 'Invalid or missing webhook signature.' },
      { status: 401 }
    );
  }

  let rawBody = '';
  try {
    rawBody = await request.text();
  } catch {
    return NextResponse.json({ error: 'Unable to read request body.' }, { status: 400 });
  }

  let payload: WebhookEnvelope;
  try {
    const parsed = JSON.parse(rawBody) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return NextResponse.json({ error: 'Invalid webhook payload object.' }, { status: 400 });
    }
    payload = parsed as WebhookEnvelope;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON webhook payload.' }, { status: 400 });
  }

  const candidateProvider = payload.provider ?? 'FLUTTERWAVE';
  const provider: BillingProvider = VALID_PROVIDERS.has(candidateProvider)
    ? candidateProvider
    : 'FLUTTERWAVE';

  const eventType =
    payload.eventType?.trim() ||
    payload.event?.trim() ||
    payload.data?.status?.trim() ||
    'subscription.updated';

  const eventId =
    payload.eventId?.trim() ||
    (payload.data?.id !== undefined ? `${eventType}:${String(payload.data.id)}` : '') ||
    crypto.createHash('sha256').update(rawBody).digest('hex');

  const meta = payload.data?.meta;
  const tenantIdInput =
    payload.tenantId?.trim() || meta?.tenantId?.trim() || meta?.tenant_id?.trim() || '';
  const tenantSlugInput = (
    payload.tenantSlug?.trim() ||
    meta?.tenantSlug?.trim() ||
    meta?.tenant_slug?.trim() ||
    ''
  ).toLowerCase();

  const candidatePlan = (payload.planCode || meta?.planCode || meta?.plan_code || 'STARTER') as PlanCode;
  const planCode: PlanCode = VALID_PLANS.has(candidatePlan) ? candidatePlan : 'STARTER';
  const limits = PLAN_ENTITLEMENTS[planCode];
  const stateDecision = mapEventToTenantState(
    eventType,
    payload.data?.status,
    payload.status
  );

  let conn: Awaited<ReturnType<typeof createMySqlConnection>> = null;
  try {
    conn = await createMySqlConnection();
  } catch (connErr) {
    console.error('[billing/webhook] database connection error:', connErr);
    return NextResponse.json(
      { error: 'Database connection unavailable.' },
      { status: 503 }
    );
  }

  if (!conn) {
    return NextResponse.json(
      { error: 'Database connection unavailable.' },
      { status: 503 }
    );
  }

  try {
    const [existingRows] = await conn.execute<ExistingEventRow[]>(
      `SELECT id, processed_at
       FROM billing_webhook_events
       WHERE provider = ? AND event_id = ?
       LIMIT 1`,
      [provider, eventId]
    );

    if (Array.isArray(existingRows) && existingRows.length > 0 && existingRows[0].processed_at) {
      return NextResponse.json(
        { ok: true, idempotentReplay: true, eventId },
        { status: 200 }
      );
    }

    let resolvedTenantId: string | null = null;
    if (tenantIdInput) {
      const [rows] = await conn.execute<TenantLookupRow[]>(
        `SELECT id, slug FROM tenants WHERE id = ? LIMIT 1`,
        [tenantIdInput]
      );
      if (rows[0]) resolvedTenantId = String(rows[0].id);
    }
    if (!resolvedTenantId && tenantSlugInput) {
      const [rows] = await conn.execute<TenantLookupRow[]>(
        `SELECT id, slug FROM tenants WHERE slug = ? LIMIT 1`,
        [tenantSlugInput]
      );
      if (rows[0]) resolvedTenantId = String(rows[0].id);
    }

    const webhookRowId = `wh_${crypto.randomUUID().replace(/-/g, '').slice(0, 24)}`;
    await conn.execute(
      `INSERT INTO billing_webhook_events
         (id, tenant_id, provider, event_id, event_type, payload_json, processed_at)
       VALUES (?, ?, ?, ?, ?, CAST(? AS JSON), NULL)
       ON DUPLICATE KEY UPDATE
         tenant_id = COALESCE(VALUES(tenant_id), tenant_id),
         event_type = VALUES(event_type)`,
      [webhookRowId, resolvedTenantId, provider, eventId, eventType, rawBody]
    );

    if (!resolvedTenantId) {
      await conn.execute(
        `UPDATE billing_webhook_events
         SET processed_at = UTC_TIMESTAMP()
         WHERE provider = ? AND event_id = ?`,
        [provider, eventId]
      );
      return NextResponse.json(
        {
          ok: true,
          eventId,
          entitlementUpdated: false,
          reason: 'No matching tenant found in webhook metadata.',
        },
        { status: 202 }
      );
    }

    const periodEndDate = payload.periodEndIso
      ? new Date(payload.periodEndIso)
      : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    const validPeriodEnd = Number.isNaN(periodEndDate.getTime())
      ? new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
      : periodEndDate;
    const periodEndSql = validPeriodEnd.toISOString().slice(0, 19).replace('T', ' ');

    const subId = `sub_${resolvedTenantId.replace(/^ten_/, '')}`;
    const externalSubId = payload.externalSubscriptionId?.trim() || null;

    await conn.beginTransaction();
    try {
      await conn.execute(
        `UPDATE tenants
         SET status = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [stateDecision.tenantStatus, resolvedTenantId]
      );

      await conn.execute(
        `INSERT INTO tenant_subscriptions
           (id, tenant_id, plan_code, billing_provider, external_subscription_id,
            max_units, max_branches, max_staff_seats, current_period_end)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           plan_code = VALUES(plan_code),
           billing_provider = VALUES(billing_provider),
           external_subscription_id = COALESCE(VALUES(external_subscription_id), external_subscription_id),
           max_units = VALUES(max_units),
           max_branches = VALUES(max_branches),
           max_staff_seats = VALUES(max_staff_seats),
           current_period_end = VALUES(current_period_end),
           updated_at = CURRENT_TIMESTAMP`,
        [
          subId,
          resolvedTenantId,
          planCode,
          provider,
          externalSubId,
          limits.maxUnits,
          limits.maxBranches,
          limits.maxStaffSeats,
          periodEndSql,
        ]
      );

      await conn.execute(
        `UPDATE billing_webhook_events
         SET processed_at = UTC_TIMESTAMP()
         WHERE provider = ? AND event_id = ?`,
        [provider, eventId]
      );

      await conn.commit();
    } catch (txErr) {
      try {
        await conn.rollback();
      } catch (rollbackErr) {
        console.error('[billing/webhook] rollback error:', rollbackErr);
      }
      throw txErr;
    }

    return NextResponse.json(
      {
        ok: true,
        eventId,
        tenantId: resolvedTenantId,
        tenantStatus: stateDecision.tenantStatus,
        planCode,
        entitlements: limits,
        currentPeriodEnd: validPeriodEnd.toISOString(),
      },
      { status: 200 }
    );
  } catch (err) {
    console.error('[billing/webhook] processing error:', err);
    return NextResponse.json(
      { error: 'Failed to process billing webhook.' },
      { status: 500 }
    );
  } finally {
    try {
      await conn.end();
    } catch (closeErr) {
      console.error('[billing/webhook] connection release error:', closeErr);
    }
  }
}