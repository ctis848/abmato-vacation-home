import type { RowDataPacket } from 'mysql2/promise';
import type { NextRequest } from 'next/server';
import { createMySqlConnection, getMySqlPool } from '@/lib/db';

export type TenantStatus =
  | 'TRIALING'
  | 'ACTIVE'
  | 'PAST_DUE'
  | 'SUSPENDED'
  | 'CANCELED';

export type PlanCode =
  | 'STARTER'
  | 'PRO'
  | 'ENTERPRISE'
  | 'LICENSE_SELF_HOSTED';

export interface TenantRecord {
  id: string;
  slug: string;
  brandName: string;
  legalName: string | null;
  customDomain: string | null;
  supportEmail: string | null;
  supportPhone: string | null;
  defaultCurrency: string;
  status: TenantStatus;
}

export interface TenantSubscriptionRecord {
  id: string;
  tenantId: string;
  planCode: PlanCode;
  billingProvider: 'FLUTTERWAVE' | 'PAYSTACK' | 'STRIPE' | 'MANUAL_INVOICE';
  maxUnits: number;
  maxBranches: number;
  maxStaffSeats: number;
  currentPeriodEnd: string | null;
}

export interface TenantBranchRecord {
  id: string;
  tenantId: string;
  code: string;
  name: string;
  cityLabel: string;
  isActive: boolean;
  sortOrder: number;
}

export interface TenantContext {
  tenant: TenantRecord;
  subscription: TenantSubscriptionRecord | null;
  branches: TenantBranchRecord[];
  isEntitled: boolean;
  entitlementReason?: string;
}

interface TenantRow extends RowDataPacket {
  id: string;
  slug: string;
  brand_name: string;
  legal_name: string | null;
  custom_domain: string | null;
  support_email: string | null;
  support_phone: string | null;
  default_currency: string;
  status: TenantStatus;
}

interface SubscriptionRow extends RowDataPacket {
  id: string;
  tenant_id: string;
  plan_code: PlanCode;
  billing_provider: 'FLUTTERWAVE' | 'PAYSTACK' | 'STRIPE' | 'MANUAL_INVOICE';
  max_units: number;
  max_branches: number;
  max_staff_seats: number;
  current_period_end: Date | string | null;
}

interface BranchRow extends RowDataPacket {
  id: string;
  tenant_id: string;
  code: string;
  name: string;
  city_label: string;
  is_active: number | boolean;
  sort_order: number;
}

interface CountRow extends RowDataPacket {
  cnt: number;
}

export class TenantQuotaError extends Error {
  readonly code:
    | 'SUBSCRIPTION_INACTIVE'
    | 'UNIT_LIMIT'
    | 'STAFF_SEAT_LIMIT'
    | 'BRANCH_LIMIT';
  readonly status: number;

  constructor(
    code: TenantQuotaError['code'],
    message: string,
    status = 403
  ) {
    super(message);
    this.name = 'TenantQuotaError';
    this.code = code;
    this.status = status;
  }
}

const DEFAULT_TENANT_ID =
  process.env.DEFAULT_TENANT_ID?.trim() || 'ten_abmato';
const CONTEXT_CACHE_TTL_MS = 15_000;

const DEFAULT_BRANCHES: TenantBranchRecord[] = [
  {
    id: 'br_abmato_abj',
    tenantId: DEFAULT_TENANT_ID,
    code: 'ABJ',
    name: 'Abuja',
    cityLabel: 'Abuja, FCT',
    isActive: true,
    sortOrder: 1,
  },
  {
    id: 'br_abmato_los',
    tenantId: DEFAULT_TENANT_ID,
    code: 'LOS',
    name: 'Lagos',
    cityLabel: 'Lagos, Nigeria',
    isActive: true,
    sortOrder: 2,
  },
  {
    id: 'br_abmato_ogb',
    tenantId: DEFAULT_TENANT_ID,
    code: 'OGB',
    name: 'Ogbomoso',
    cityLabel: 'Ogbomoso, Oyo',
    isActive: true,
    sortOrder: 3,
  },
];

const contextCache = new Map<
  string,
  { expiresAt: number; value: TenantContext }
>();

export function invalidateTenantContextCache(tenantId?: string): void {
  if (!tenantId) {
    contextCache.clear();
    return;
  }
  for (const [key, entry] of contextCache.entries()) {
    if (key.includes(tenantId) || entry.value.tenant.id === tenantId) {
      contextCache.delete(key);
    }
  }
}

export function isPlatformOwnerEmail(email: string | undefined | null): boolean {
  const clean = email?.trim().toLowerCase();
  if (!clean) return false;
  const configured = (process.env.PLATFORM_OWNER_EMAILS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (configured.length > 0) {
    return configured.includes(clean);
  }
  return clean === 'superadmin@abmatos.com';
}

function normalizeHost(rawHost: string | null | undefined): string {
  if (!rawHost) return '';
  return rawHost.split(',')[0].trim().toLowerCase().replace(/:\d+$/, '');
}

function mapTenantRow(row: TenantRow): TenantRecord {
  return {
    id: String(row.id),
    slug: String(row.slug),
    brandName: String(row.brand_name),
    legalName: row.legal_name ? String(row.legal_name) : null,
    customDomain: row.custom_domain ? String(row.custom_domain) : null,
    supportEmail: row.support_email ? String(row.support_email) : null,
    supportPhone: row.support_phone ? String(row.support_phone) : null,
    defaultCurrency: String(row.default_currency || 'NGN'),
    status: row.status,
  };
}

function mapSubscriptionRow(row: SubscriptionRow): TenantSubscriptionRecord {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    planCode: row.plan_code,
    billingProvider: row.billing_provider,
    maxUnits: Number(row.max_units ?? 0),
    maxBranches: Number(row.max_branches ?? 0),
    maxStaffSeats: Number(row.max_staff_seats ?? 0),
    currentPeriodEnd:
      row.current_period_end instanceof Date
        ? row.current_period_end.toISOString()
        : row.current_period_end
        ? String(row.current_period_end)
        : null,
  };
}

function mapBranchRow(row: BranchRow): TenantBranchRecord {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    code: String(row.code).toUpperCase(),
    name: String(row.name),
    cityLabel: String(row.city_label || row.name),
    isActive: Boolean(Number(row.is_active ?? 1)),
    sortOrder: Number(row.sort_order ?? 0),
  };
}

function evaluateEntitlement(
  tenant: TenantRecord,
  subscription: TenantSubscriptionRecord | null
): { isEntitled: boolean; reason?: string } {
  if (tenant.status === 'SUSPENDED' || tenant.status === 'CANCELED') {
    return {
      isEntitled: false,
      reason: `Tenant workspace is ${tenant.status.toLowerCase()}.`,
    };
  }

  if (!subscription) {
    return {
      isEntitled: false,
      reason: 'No active subscription or license found for this workspace.',
    };
  }

  if (subscription.currentPeriodEnd) {
    const expiry = new Date(subscription.currentPeriodEnd).getTime();
    if (Number.isFinite(expiry) && expiry < Date.now()) {
      return {
        isEntitled: false,
        reason: 'Subscription period has expired.',
      };
    }
  }

  return { isEntitled: true };
}

async function withDb<T>(
  fn: (exec: {
    query: <R extends RowDataPacket[]>(
      sql: string,
      params?: unknown[]
    ) => Promise<[R, unknown]>;
  }) => Promise<T>
): Promise<T | null> {
  const pool = getMySqlPool();
  if (pool) {
    return fn(pool);
  }
  const conn = await createMySqlConnection();
  if (!conn) return null;
  try {
    return await fn(conn);
  } finally {
    await conn.end();
  }
}

export async function loadTenantBranches(
  tenantId: string,
  includeInactive = false
): Promise<TenantBranchRecord[]> {
  const rows = await withDb(async (exec) => {
    try {
      const sql = includeInactive
        ? `SELECT id, tenant_id, code, name, city_label, is_active, sort_order
           FROM tenant_branches
           WHERE tenant_id = ?
           ORDER BY sort_order ASC, name ASC`
        : `SELECT id, tenant_id, code, name, city_label, is_active, sort_order
           FROM tenant_branches
           WHERE tenant_id = ? AND is_active = 1
           ORDER BY sort_order ASC, name ASC`;
      const [res] = await exec.query<BranchRow[]>(sql, [tenantId]);
      return res;
    } catch {
      return null;
    }
  });

  if (Array.isArray(rows) && rows.length > 0) {
    return rows.map(mapBranchRow);
  }

  if (tenantId === DEFAULT_TENANT_ID) {
    return DEFAULT_BRANCHES.map((b) => ({ ...b, tenantId }));
  }

  return [];
}

export async function isActiveTenantBranch(
  tenantId: string,
  locationOrCode: string | null | undefined
): Promise<boolean> {
  const target = locationOrCode?.trim().toLowerCase();
  if (!target) return false;
  const branches = await loadTenantBranches(tenantId, false);
  return branches.some(
    (b) =>
      b.name.toLowerCase() === target || b.code.toLowerCase() === target
  );
}

/**
 * Resolves the active tenant, subscription entitlements, and active branches.
 * Priority:
 *  1. Verified custom domain (Host / x-forwarded-host)
 *  2. Explicit tenant override header (x-tenant-id / x-tenant-slug) when allowed
 *  3. DEFAULT_TENANT_ID (defaults to ten_abmato)
 */
export async function resolveTenantContext(
  request: NextRequest | Request,
  explicitTenantId?: string | null
): Promise<TenantContext | null> {
  const headers = request.headers;
  const host = normalizeHost(
    headers.get('x-forwarded-host') ?? headers.get('host')
  );
  const allowHeaderOverride =
    process.env.ALLOW_TENANT_HEADER === 'true' ||
    process.env.NODE_ENV !== 'production';
  const headerSlug = allowHeaderOverride
    ? headers.get('x-tenant-slug')?.trim().toLowerCase() || ''
    : '';
  const headerTenantId = allowHeaderOverride
    ? (explicitTenantId || headers.get('x-tenant-id') || '').trim()
    : (explicitTenantId || '').trim();

  const cacheKey = `${host || 'local'}|${headerTenantId || 'none'}|${headerSlug || 'default'}|${DEFAULT_TENANT_ID}`;
  const cached = contextCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.value;
  }

  const result = await withDb(async (exec) => {
    let tenantRow: TenantRow | null = null;

    if (host && host !== 'localhost' && host !== '127.0.0.1') {
      const [domainRows] = await exec.query<TenantRow[]>(
        `SELECT id, slug, brand_name, legal_name, custom_domain, support_email,
                support_phone, default_currency, status
         FROM tenants
         WHERE custom_domain = ?
         LIMIT 1`,
        [host]
      );
      if (Array.isArray(domainRows) && domainRows.length > 0) {
        tenantRow = domainRows[0];
      }
    }

    if (!tenantRow && headerTenantId) {
      const [idRows] = await exec.query<TenantRow[]>(
        `SELECT id, slug, brand_name, legal_name, custom_domain, support_email,
                support_phone, default_currency, status
         FROM tenants
         WHERE id = ?
         LIMIT 1`,
        [headerTenantId]
      );
      if (Array.isArray(idRows) && idRows.length > 0) {
        tenantRow = idRows[0];
      }
    }

    if (!tenantRow && headerSlug) {
      const [slugRows] = await exec.query<TenantRow[]>(
        `SELECT id, slug, brand_name, legal_name, custom_domain, support_email,
                support_phone, default_currency, status
         FROM tenants
         WHERE slug = ?
         LIMIT 1`,
        [headerSlug]
      );
      if (Array.isArray(slugRows) && slugRows.length > 0) {
        tenantRow = slugRows[0];
      }
    }

    if (!tenantRow) {
      const [defaultRows] = await exec.query<TenantRow[]>(
        `SELECT id, slug, brand_name, legal_name, custom_domain, support_email,
                support_phone, default_currency, status
         FROM tenants
         WHERE id = ?
         LIMIT 1`,
        [DEFAULT_TENANT_ID]
      );
      if (Array.isArray(defaultRows) && defaultRows.length > 0) {
        tenantRow = defaultRows[0];
      }
    }

    if (!tenantRow) return null;

    const tenant = mapTenantRow(tenantRow);

    const [subRows] = await exec.query<SubscriptionRow[]>(
      `SELECT id, tenant_id, plan_code, billing_provider, max_units,
              max_branches, max_staff_seats, current_period_end
       FROM tenant_subscriptions
       WHERE tenant_id = ?
       LIMIT 1`,
      [tenant.id]
    );

    const subscription =
      Array.isArray(subRows) && subRows.length > 0
        ? mapSubscriptionRow(subRows[0])
        : null;

    const branches = await loadTenantBranches(tenant.id, false);
    const entitlement = evaluateEntitlement(tenant, subscription);

    return {
      tenant,
      subscription,
      branches,
      isEntitled: entitlement.isEntitled,
      entitlementReason: entitlement.reason,
    } satisfies TenantContext;
  });

  if (result) {
    contextCache.set(cacheKey, {
      expiresAt: Date.now() + CONTEXT_CACHE_TTL_MS,
      value: result,
    });
  }

  return result;
}

export async function assertCanCreateUnit(ctx: TenantContext): Promise<void> {
  if (!ctx.isEntitled || !ctx.subscription) {
    throw new TenantQuotaError(
      'SUBSCRIPTION_INACTIVE',
      ctx.entitlementReason || 'Workspace subscription is inactive.'
    );
  }

  if (ctx.subscription.maxUnits <= 0) return;

  const count = await withDb(async (exec) => {
    const [rows] = await exec.query<CountRow[]>(
      `SELECT COUNT(*) AS cnt FROM property_units WHERE tenant_id = ?`,
      [ctx.tenant.id]
    );
    return Number(rows[0]?.cnt ?? 0);
  });

  if (count !== null && count >= ctx.subscription.maxUnits) {
    throw new TenantQuotaError(
      'UNIT_LIMIT',
      `Plan limit reached: ${ctx.subscription.maxUnits} room/unit(s) allowed on ${ctx.subscription.planCode}.`
    );
  }
}

export async function assertCanCreateBranch(
  ctx: TenantContext,
  targetBranchId?: string
): Promise<void> {
  if (!ctx.isEntitled || !ctx.subscription) {
    throw new TenantQuotaError(
      'SUBSCRIPTION_INACTIVE',
      ctx.entitlementReason || 'Workspace subscription is inactive.'
    );
  }

  // maxBranches <= 0 represents unlimited branches for SaaS expansion.
  if (ctx.subscription.maxBranches <= 0) return;

  const activeCount = await withDb(async (exec) => {
    try {
      const sql = targetBranchId
        ? `SELECT COUNT(*) AS cnt FROM tenant_branches WHERE tenant_id = ? AND is_active = 1 AND id <> ?`
        : `SELECT COUNT(*) AS cnt FROM tenant_branches WHERE tenant_id = ? AND is_active = 1`;
      const params = targetBranchId
        ? [ctx.tenant.id, targetBranchId]
        : [ctx.tenant.id];
      const [rows] = await exec.query<CountRow[]>(sql, params);
      return Number(rows[0]?.cnt ?? 0);
    } catch {
      return null;
    }
  });

  if (activeCount !== null && activeCount >= ctx.subscription.maxBranches) {
    throw new TenantQuotaError(
      'BRANCH_LIMIT',
      `Plan limit reached: ${ctx.subscription.maxBranches} active branch(es) allowed on ${ctx.subscription.planCode}.`
    );
  }
}

export async function assertCanCreateStaffSeat(
  ctx: TenantContext
): Promise<void> {
  if (!ctx.isEntitled || !ctx.subscription) {
    throw new TenantQuotaError(
      'SUBSCRIPTION_INACTIVE',
      ctx.entitlementReason || 'Workspace subscription is inactive.'
    );
  }

  if (ctx.subscription.maxStaffSeats <= 0) return;

  const count = await withDb(async (exec) => {
    try {
      const [rows] = await exec.query<CountRow[]>(
        `SELECT COUNT(*) AS cnt
         FROM tenant_memberships
         WHERE tenant_id = ? AND is_active = 1`,
        [ctx.tenant.id]
      );
      return Number(rows[0]?.cnt ?? 0);
    } catch {
      return null;
    }
  });

  if (count !== null && count >= ctx.subscription.maxStaffSeats) {
    throw new TenantQuotaError(
      'STAFF_SEAT_LIMIT',
      `Plan limit reached: ${ctx.subscription.maxStaffSeats} active staff seat(s) allowed on ${ctx.subscription.planCode}.`
    );
  }
}