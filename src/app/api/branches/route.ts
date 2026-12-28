import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createMySqlConnection, getMySqlPool } from '@/lib/db';
import { hasPermission } from '@/lib/rbac';
import { recordAuditLog } from '@/app/api/audit-logs/route';
import {
  ADMIN_SESSION_COOKIE,
  verifyAdminSessionToken,
} from '@/lib/pms/adminAuth';
import {
  assertCanCreateBranch,
  invalidateTenantContextCache,
  loadTenantBranches,
  resolveTenantContext,
  TenantQuotaError,
} from '@/lib/tenant-context';
import type { StaffRole } from '@/types/booking';

const FALLBACK_BRANCHES = [
  {
    id: 'br_abmato_abj',
    code: 'ABJ',
    name: 'Abuja',
    cityLabel: 'Abuja, FCT',
    isActive: true,
  },
  {
    id: 'br_abmato_los',
    code: 'LOS',
    name: 'Lagos',
    cityLabel: 'Lagos, Nigeria',
    isActive: true,
  },
  {
    id: 'br_abmato_ogb',
    code: 'OGB',
    name: 'Ogbomoso',
    cityLabel: 'Ogbomoso, Oyo',
    isActive: true,
  },
];

export async function GET(request: NextRequest) {
  try {
    const includeInactive =
      new URL(request.url).searchParams.get('includeInactive') === 'true';

    if (includeInactive) {
      const token = request.cookies.get(ADMIN_SESSION_COOKIE)?.value;
      const session = await verifyAdminSessionToken(token);
      if (!session) {
        return NextResponse.json(
          { error: 'Unauthorized: staff session required.' },
          { status: 401 }
        );
      }
    }

    const ctx = await resolveTenantContext(request);
    if (!ctx) {
      return NextResponse.json(
        {
          tenantId: 'ten_abmato',
          tenantSlug: 'abmato',
          maxBranches: 3,
          count: FALLBACK_BRANCHES.length,
          branches: FALLBACK_BRANCHES,
          persistedToDatabase: false,
        },
        { status: 200 }
      );
    }

    let branches = FALLBACK_BRANCHES;
    let persistedToDatabase = true;
    try {
      const loaded = await loadTenantBranches(ctx.tenant.id, includeInactive);
      if (Array.isArray(loaded) && loaded.length > 0) {
        branches = loaded as typeof FALLBACK_BRANCHES;
      }
    } catch (err) {
      console.error('[branches] loadTenantBranches fallback:', err);
      persistedToDatabase = false;
    }

    return NextResponse.json(
      {
        tenantId: ctx.tenant.id,
        tenantSlug: ctx.tenant.slug,
        maxBranches: ctx.subscription?.maxBranches ?? 0,
        count: branches.length,
        branches,
        persistedToDatabase,
      },
      { status: 200 }
    );
  } catch (err) {
    console.error('[branches] GET failed:', err);
    return NextResponse.json(
      {
        tenantId: 'ten_abmato',
        tenantSlug: 'abmato',
        maxBranches: 3,
        count: FALLBACK_BRANCHES.length,
        branches: FALLBACK_BRANCHES,
        persistedToDatabase: false,
      },
      { status: 200 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const token = request.cookies.get(ADMIN_SESSION_COOKIE)?.value;
    const session = await verifyAdminSessionToken(token);
    if (!session) {
      return NextResponse.json(
        { error: 'Unauthorized: valid staff session required.' },
        { status: 401 }
      );
    }

    const role = session.role as StaffRole;
    if (role !== 'SUPER_ADMIN' && !hasPermission(role, 'MANAGE_PROPERTIES')) {
      return NextResponse.json(
        { error: 'Forbidden: insufficient privileges to manage branches.' },
        { status: 403 }
      );
    }

    const ctx = await resolveTenantContext(request);
    if (!ctx) {
      return NextResponse.json(
        { error: 'Unable to resolve tenant context.' },
        { status: 400 }
      );
    }

    const body = (await request.json()) as {
      id?: string;
      code?: string;
      name?: string;
      cityLabel?: string;
      isActive?: boolean;
      sortOrder?: number;
    };

    const code = body.code?.trim().toUpperCase() ?? '';
    const name = body.name?.trim() ?? '';
    const cityLabel = body.cityLabel?.trim() || name;
    const isActive = body.isActive !== false;
    const sortOrder = Number.isFinite(Number(body.sortOrder))
      ? Math.round(Number(body.sortOrder))
      : 50;

    if (!code || code.length < 2 || code.length > 16 || !name) {
      return NextResponse.json(
        { error: 'Branch code (2-16 chars) and name are required.' },
        { status: 400 }
      );
    }

    const branchId =
      body.id?.trim() ||
      `br_${ctx.tenant.slug}_${code.toLowerCase()}_${crypto
        .randomBytes(3)
        .toString('hex')}`;

    if (isActive) {
      await assertCanCreateBranch(ctx, branchId);
    }

    const pool = getMySqlPool();
    const conn = pool ? null : await createMySqlConnection();
    if (!pool && !conn) {
      return NextResponse.json(
        { error: 'Database unavailable: cannot save branch.' },
        { status: 503 }
      );
    }

    try {
      const exec = pool ?? conn!;
      await exec.execute(
        `INSERT INTO tenant_branches (
          id, tenant_id, code, name, city_label, is_active, sort_order
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          name = VALUES(name),
          city_label = VALUES(city_label),
          is_active = VALUES(is_active),
          sort_order = VALUES(sort_order)`,
        [
          branchId,
          ctx.tenant.id,
          code,
          name,
          cityLabel,
          isActive ? 1 : 0,
          sortOrder,
        ]
      );
    } finally {
      if (conn) await conn.end();
    }

    invalidateTenantContextCache(ctx.tenant.id);

    recordAuditLog({
      tenantId: ctx.tenant.id,
      actorEmail: session.email,
      actorRole: role,
      action: 'TENANT_BRANCH_UPSERTED',
      entityType: 'PROPERTY',
      entityId: code,
      details: `[tenant:${ctx.tenant.id}] Upserted branch ${name} (${code}, active=${isActive}).`,
    });

    const branches = await loadTenantBranches(ctx.tenant.id, true);
    return NextResponse.json(
      {
        message: `Branch ${name} (${code}) saved for ${ctx.tenant.brandName}.`,
        tenantId: ctx.tenant.id,
        branches,
      },
      { status: 201 }
    );
  } catch (err) {
    if (err instanceof TenantQuotaError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status }
      );
    }
    console.error('[branches] POST failed:', err);
    return NextResponse.json(
      { error: 'Invalid branch payload.' },
      { status: 400 }
    );
  }
}