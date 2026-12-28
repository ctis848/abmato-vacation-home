import { NextRequest, NextResponse } from 'next/server';
import { authenticateStaffCredentials } from '@/app/api/staff/route';
import { recordAuditLog } from '@/app/api/audit-logs/route';
import {
  clearAdminSessionCookies,
  isHttpsRequest,
  setAdminSessionCookie,
  signAdminSessionToken,
} from '@/lib/pms/adminAuth';
import {
  isPlatformOwnerEmail,
  resolveTenantContext,
} from '@/lib/tenant-context';
import type { StaffUser } from '@/types/booking';

function safeRecordAudit(params: Parameters<typeof recordAuditLog>[0]): void {
  try {
    recordAuditLog(params);
  } catch (err) {
    console.error('[auth/login] audit log skipped:', err);
  }
}

export async function POST(request: NextRequest) {
  const secure = isHttpsRequest(request.headers, request.nextUrl.protocol);

  let email = '';
  let password = '';
  let requestedTenantId = '';

  try {
    const body = (await request.json()) as {
      email?: string;
      password?: string;
      tenantId?: string;
    };
    email = body.email?.trim().toLowerCase() ?? '';
    password = body.password ?? '';
    requestedTenantId = body.tenantId?.trim() ?? '';
  } catch {
    return NextResponse.json(
      { error: 'Invalid login payload.' },
      { status: 400 }
    );
  }

  if (!email || !password) {
    return NextResponse.json(
      { error: 'Email and password are required.' },
      { status: 400 }
    );
  }

  let tenantId = 'ten_abmato';
  let tenantStatus = 'ACTIVE';
  try {
    const ctx = await resolveTenantContext(request, requestedTenantId || null);
    if (ctx?.tenant?.id) {
      tenantId = ctx.tenant.id;
      tenantStatus = ctx.tenant.status;
    } else if (requestedTenantId) {
      tenantId = requestedTenantId;
    }
  } catch (err) {
    console.error('[auth/login] resolveTenantContext fallback:', err);
  }

  const platformOwner = isPlatformOwnerEmail(email);

  if (
    !platformOwner &&
    (tenantStatus === 'SUSPENDED' || tenantStatus === 'CANCELED')
  ) {
    const suspendedRes = NextResponse.json(
      {
        error: `Subscription for ${tenantId} is ${tenantStatus.toLowerCase()}. Contact platform support.`,
      },
      { status: 403 }
    );
    clearAdminSessionCookies(suspendedRes, { secure });
    return suspendedRes;
  }

  let user: StaffUser | null = null;
  try {
    const authFn = authenticateStaffCredentials as (
      e: string,
      p: string,
      t?: string
    ) => Promise<StaffUser | null>;
    user = await authFn(email, password, tenantId);
  } catch (err) {
    console.error('[auth/login] authenticateStaffCredentials failed:', err);
    return NextResponse.json(
      { error: 'Authentication service error. Check server logs.' },
      { status: 500 }
    );
  }

  if (!user) {
    safeRecordAudit({
      tenantId,
      actorEmail: email,
      actorRole: 'SYSTEM',
      action: 'STAFF_LOGIN_FAILED',
      entityType: 'AUTH',
      entityId: email,
      details: `[tenant:${tenantId}] Failed login attempt for ${email}.`,
    });

    const failRes = NextResponse.json(
      { error: 'Invalid email, password, tenant scope, or inactive account.' },
      { status: 401 }
    );
    clearAdminSessionCookies(failRes, { secure });
    return failRes;
  }

  const effectiveIsPlatformOwner =
    platformOwner && user.role === 'SUPER_ADMIN';

  safeRecordAudit({
    tenantId,
    actorEmail: user.email,
    actorRole: user.role,
    action: 'STAFF_LOGIN_SUCCESS',
    entityType: 'AUTH',
    entityId: user.id,
    details: `[tenant:${tenantId}] ${user.fullName} (${user.role}) signed in${
      effectiveIsPlatformOwner ? ' [PLATFORM_OWNER]' : ''
    }.`,
  });

  const token = await signAdminSessionToken({
    email: user.email,
    role: user.role,
    tenantId,
    isPlatformOwner: effectiveIsPlatformOwner,
  });

  if (!token) {
    return NextResponse.json(
      { error: 'Session signing secret is not configured on the server.' },
      { status: 503 }
    );
  }

  const response = NextResponse.json(
    {
      authenticated: true,
      tenantId,
      isPlatformOwner: effectiveIsPlatformOwner,
      user,
    },
    { status: 200 }
  );

  clearAdminSessionCookies(response, { secure });
  setAdminSessionCookie(response, token, { secure });
  return response;
}