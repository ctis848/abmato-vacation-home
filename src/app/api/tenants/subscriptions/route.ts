import crypto from 'crypto';
import type { RowDataPacket } from 'mysql2/promise';
import { NextRequest, NextResponse } from 'next/server';
import { getMySqlPool } from '@/lib/db';
import {
  ADMIN_SESSION_COOKIE,
  verifyAdminSessionToken,
} from '@/lib/pms/adminAuth';
import {
  invalidateTenantContextCache,
  isPlatformOwnerEmail,
} from '@/lib/tenant-context';

export type SubscriptionPlan = 'STARTER' | 'GROWTH' | 'ENTERPRISE';
export type SubscriptionStatus = 'TRIAL' | 'ACTIVE' | 'SUSPENDED';

export interface TenantSubscriptionRecord {
  tenantId: string;
  propertyName: string;
  slug: string;
  customDomain?: string;
  contactEmail: string;
  plan: SubscriptionPlan;
  status: SubscriptionStatus;
  primaryCurrency: 'NGN' | 'USD' | 'EUR' | 'GBP';
  branches: string[];
  maxRooms: number;
  maxStaff: number;
  maxBranches: number;
  billingCycleEnd: string;
  createdAt: string;
}

interface TenantRow extends RowDataPacket {
  id: string;
  name: string | null;
  slug: string | null;
  custom_domain: string | null;
  contact_email: string | null;
  plan: string | null;
  status: string | null;
  primary_currency: string | null;
  branches_json: string | null;
  max_rooms: number | null;
  max_staff: number | null;
  max_branches: number | null;
  billing_cycle_end: Date | string | null;
  created_at: Date | string | null;
}

const DEFAULT_TENANT_ID = 'ten_abmato';

function slugify(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function hashInitialPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password.trim(), salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

function hasValidWorkerSecret(request: NextRequest): boolean {
  const expected = (
    process.env.OUTBOX_WORKER_SECRET ||
    process.env.CRON_SECRET ||
    ''
  ).trim();
  if (!expected) return false;

  const provided = (request.headers.get('x-worker-secret') || '').trim();
  if (!provided) return false;

  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function requirePlatformOwner(request: NextRequest) {
  if (hasValidWorkerSecret(request)) {
    const ownerEmail = (
      request.headers.get('x-platform-owner-email') ||
      'platform@ctistech.com'
    )
      .trim()
      .toLowerCase();

    return {
      session: {
        email: ownerEmail,
        role: 'SUPER_ADMIN',
        tenantId: DEFAULT_TENANT_ID,
        isPlatformOwner: true,
      },
    };
  }

  const token = request.cookies.get(ADMIN_SESSION_COOKIE)?.value;
  const session = await verifyAdminSessionToken(token);
  if (!session) {
    return { error: NextResponse.json({ error: 'Unauthorized.' }, { status: 401 }) };
  }
  const owner =
    Boolean(session.isPlatformOwner) || isPlatformOwnerEmail(session.email);
  if (session.role !== 'SUPER_ADMIN' || !owner) {
    return {
      error: NextResponse.json(
        { error: 'Forbidden: platform-owner privileges required.' },
        { status: 403 }
      ),
    };
  }
  return { session };
}

export async function GET(request: NextRequest) {
  const auth = await requirePlatformOwner(request);
  if ('error' in auth) return auth.error;

  const pool = getMySqlPool();
  if (!pool) {
    return NextResponse.json({
      subscriptions: [
        {
          tenantId: DEFAULT_TENANT_ID,
          propertyName: 'Abmato Vacation Home',
          slug: 'abmato-vacation-home',
          contactEmail: 'superadmin@abmatos.com',
          plan: 'ENTERPRISE',
          status: 'ACTIVE',
          primaryCurrency: 'NGN',
          branches: ['Abuja', 'Lagos', 'Ogbomoso'],
          maxRooms: 500,
          maxStaff: 250,
          maxBranches: 0,
          billingCycleEnd: '2027-12-26T00:00:00.000Z',
          createdAt: '2026-12-01T00:00:00.000Z',
        },
      ],
      source: 'fallback',
    });
  }

  try {
    const [rows] = await pool.query<TenantRow[]>(
      `SELECT id, name, slug, custom_domain, contact_email, plan, status,
              primary_currency, branches_json, max_rooms, max_staff, max_branches,
              billing_cycle_end, created_at
       FROM tenant_subscriptions
       ORDER BY created_at DESC`
    );

    const subscriptions: TenantSubscriptionRecord[] = (rows ?? []).map((r) => {
      let branches: string[] = [];
      if (r.branches_json) {
        try {
          const parsed = JSON.parse(r.branches_json);
          if (Array.isArray(parsed)) branches = parsed.map(String);
        } catch {
          branches = [];
        }
      }
      return {
        tenantId: String(r.id),
        propertyName: String(r.name ?? r.id),
        slug: String(r.slug ?? slugify(r.id)),
        customDomain: r.custom_domain ? String(r.custom_domain) : undefined,
        contactEmail: String(r.contact_email ?? ''),
        plan: String(r.plan ?? 'STARTER').toUpperCase() as SubscriptionPlan,
        status: String(r.status ?? 'ACTIVE').toUpperCase() as SubscriptionStatus,
        primaryCurrency: (['NGN', 'USD', 'EUR', 'GBP'].includes(
          String(r.primary_currency)
        )
          ? String(r.primary_currency)
          : 'NGN') as 'NGN' | 'USD' | 'EUR' | 'GBP',
        branches,
        maxRooms: Number(r.max_rooms ?? 15),
        maxStaff: Number(r.max_staff ?? 10),
        maxBranches: Number(r.max_branches ?? 0),
        billingCycleEnd:
          r.billing_cycle_end instanceof Date
            ? r.billing_cycle_end.toISOString()
            : String(r.billing_cycle_end ?? ''),
        createdAt:
          r.created_at instanceof Date
            ? r.created_at.toISOString()
            : String(r.created_at ?? ''),
      };
    });

    return NextResponse.json({ subscriptions, source: 'mysql' });
  } catch (err) {
    console.error('[tenants/subscriptions] GET failed:', err);
    return NextResponse.json(
      { error: 'Could not load tenant subscriptions from database.' },
      { status: 503 }
    );
  }
}

export async function POST(request: NextRequest) {
  const auth = await requirePlatformOwner(request);
  if ('error' in auth) return auth.error;

  const pool = getMySqlPool();
  if (!pool) {
    return NextResponse.json(
      { error: 'Database unavailable: cannot register a persistent subscription.' },
      { status: 503 }
    );
  }

  try {
    const body = (await request.json()) as {
      propertyName?: string;
      slug?: string;
      tenantId?: string;
      customDomain?: string;
      contactEmail?: string;
      plan?: SubscriptionPlan;
      status?: SubscriptionStatus;
      primaryCurrency?: 'NGN' | 'USD' | 'EUR' | 'GBP';
      branches?: string[];
      maxRooms?: number;
      maxStaff?: number;
      maxBranches?: number;
      billingDays?: number;
      ownerFullName?: string;
      ownerEmail?: string;
      ownerPassword?: string;
    };

    const propertyName = body.propertyName?.trim() ?? '';
    const slug = slugify(body.slug || propertyName);
    const tenantId =
      body.tenantId?.trim() || (slug ? `ten_${slug.replace(/-/g, '_')}` : '');
    const customDomain = body.customDomain?.trim().toLowerCase() || null;
    const contactEmail = body.contactEmail?.trim().toLowerCase() ?? '';
    const plan: SubscriptionPlan = body.plan ?? 'STARTER';
    const status: SubscriptionStatus = body.status ?? 'ACTIVE';
    const primaryCurrency = body.primaryCurrency ?? 'NGN';
    const branches = Array.isArray(body.branches)
      ? body.branches.map((b) => b.trim()).filter(Boolean)
      : ['Main Branch'];
    const maxRooms = Math.max(1, Number(body.maxRooms) || 15);
    const maxStaff = Math.max(1, Number(body.maxStaff) || 10);
    // 0 means unlimited branches
    const maxBranches = Math.max(0, Number(body.maxBranches ?? 0));
    const billingDays = Math.max(7, Math.min(3650, Number(body.billingDays) || 30));

    if (!propertyName || !tenantId || !contactEmail) {
      return NextResponse.json(
        { error: 'Property name, tenant ID, and contact email are required.' },
        { status: 400 }
      );
    }

    const billingCycleEnd = new Date(
      Date.now() + billingDays * 24 * 60 * 60 * 1000
    ).toISOString();

    await pool.execute(
      `INSERT INTO tenant_subscriptions (
        id, name, slug, custom_domain, contact_email, plan, status,
        primary_currency, branches_json, max_rooms, max_staff, max_branches, billing_cycle_end
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tenantId,
        propertyName,
        slug,
        customDomain,
        contactEmail,
        plan,
        status,
        primaryCurrency,
        JSON.stringify(branches),
        maxRooms,
        maxStaff,
        maxBranches,
        billingCycleEnd.slice(0, 19).replace('T', ' '),
      ]
    );

    const ownerEmail = (body.ownerEmail || contactEmail).trim().toLowerCase();
    const ownerName = (body.ownerFullName || `${propertyName} Admin`).trim();
    if (body.ownerPassword && body.ownerPassword.trim().length >= 8) {
      const ownerId = `STF-${Date.now()}-${crypto.randomInt(100, 999)}`;
      await pool.execute(
        `INSERT INTO staff_users (
          id, tenant_id, full_name, email, password_hash, role, location, is_active
        ) VALUES (?, ?, ?, ?, ?, 'ADMIN', 'ALL', 1)
        ON DUPLICATE KEY UPDATE
          full_name = VALUES(full_name),
          is_active = 1`,
        [ownerId, tenantId, ownerName, ownerEmail, hashInitialPassword(body.ownerPassword)]
      );
    }

    invalidateTenantContextCache(tenantId);

    return NextResponse.json(
      {
        message: `Registered subscription for ${propertyName} (${tenantId}).`,
        subscription: {
          tenantId,
          propertyName,
          slug,
          customDomain: customDomain ?? undefined,
          contactEmail,
          plan,
          status,
          primaryCurrency,
          branches,
          maxRooms,
          maxStaff,
          maxBranches,
          billingCycleEnd,
          createdAt: new Date().toISOString(),
        },
      },
      { status: 201 }
    );
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code;
    if (code === 'ER_DUP_ENTRY') {
      return NextResponse.json(
        { error: 'A subscription with that tenant ID or slug already exists.' },
        { status: 409 }
      );
    }
    console.error('[tenants/subscriptions] POST failed:', err);
    return NextResponse.json(
      { error: 'Failed to save tenant subscription.' },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  const auth = await requirePlatformOwner(request);
  if ('error' in auth) return auth.error;

  const pool = getMySqlPool();
  if (!pool) {
    return NextResponse.json(
      { error: 'Database unavailable: cannot update subscription.' },
      { status: 503 }
    );
  }

  try {
    const body = (await request.json()) as {
      tenantId?: string;
      status?: SubscriptionStatus;
      plan?: SubscriptionPlan;
      maxRooms?: number;
      maxStaff?: number;
      maxBranches?: number;
      billingCycleEnd?: string;
    };

    const tenantId = body.tenantId?.trim() ?? '';
    if (!tenantId) {
      return NextResponse.json({ error: 'tenantId is required.' }, { status: 400 });
    }

    const updates: string[] = [];
    const params: Array<string | number | null> = [];

    if (body.status) {
      updates.push('status = ?');
      params.push(body.status);
    }
    if (body.plan) {
      updates.push('plan = ?');
      params.push(body.plan);
    }
    if (typeof body.maxRooms === 'number' && body.maxRooms > 0) {
      updates.push('max_rooms = ?');
      params.push(Math.round(body.maxRooms));
    }
    if (typeof body.maxStaff === 'number' && body.maxStaff > 0) {
      updates.push('max_staff = ?');
      params.push(Math.round(body.maxStaff));
    }
    if (typeof body.maxBranches === 'number' && body.maxBranches >= 0) {
      updates.push('max_branches = ?');
      params.push(Math.round(body.maxBranches));
    }
    if (body.billingCycleEnd) {
      const parsed = new Date(body.billingCycleEnd);
      if (!Number.isNaN(parsed.getTime())) {
        updates.push('billing_cycle_end = ?');
        params.push(parsed.toISOString().slice(0, 19).replace('T', ' '));
      }
    }

    if (updates.length === 0) {
      return NextResponse.json({ error: 'No updatable fields provided.' }, { status: 400 });
    }

    params.push(tenantId);
    await pool.execute(
      `UPDATE tenant_subscriptions SET ${updates.join(', ')} WHERE id = ?`,
      params
    );

    invalidateTenantContextCache(tenantId);

    const [rows] = await pool.query<TenantRow[]>(
      `SELECT id, name, slug, custom_domain, contact_email, plan, status,
              primary_currency, branches_json, max_rooms, max_staff, max_branches,
              billing_cycle_end, created_at
       FROM tenant_subscriptions WHERE id = ? LIMIT 1`,
      [tenantId]
    );

    const row = rows?.[0];
    return NextResponse.json({
      message: 'Subscription updated.',
      subscription: row
        ? {
            tenantId: String(row.id),
            propertyName: String(row.name ?? row.id),
            slug: String(row.slug ?? slugify(row.id)),
            customDomain: row.custom_domain ? String(row.custom_domain) : undefined,
            contactEmail: String(row.contact_email ?? ''),
            plan: String(row.plan ?? 'STARTER').toUpperCase() as SubscriptionPlan,
            status: String(row.status ?? 'ACTIVE').toUpperCase() as SubscriptionStatus,
            primaryCurrency: (['NGN', 'USD', 'EUR', 'GBP'].includes(
              String(row.primary_currency)
            )
              ? String(row.primary_currency)
              : 'NGN') as 'NGN' | 'USD' | 'EUR' | 'GBP',
            branches: row.branches_json ? (JSON.parse(row.branches_json) as string[]) : [],
            maxRooms: Number(row.max_rooms ?? 15),
            maxStaff: Number(row.max_staff ?? 10),
            maxBranches: Number(row.max_branches ?? 0),
            billingCycleEnd:
              row.billing_cycle_end instanceof Date
                ? row.billing_cycle_end.toISOString()
                : String(row.billing_cycle_end ?? ''),
            createdAt:
              row.created_at instanceof Date
                ? row.created_at.toISOString()
                : String(row.created_at ?? ''),
          }
        : null,
    });
  } catch (err) {
    console.error('[tenants/subscriptions] PATCH failed:', err);
    return NextResponse.json({ error: 'Failed to update subscription.' }, { status: 500 });
  }
}