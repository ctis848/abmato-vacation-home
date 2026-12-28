import { NextRequest, NextResponse } from 'next/server';
import {
  ADMIN_SESSION_COOKIE,
  clearAdminSessionCookies,
  isHttpsRequest,
  verifyAdminSessionToken,
} from '@/lib/pms/adminAuth';
import { resolveTenantContext } from '@/lib/tenant-context';

export async function GET(request: NextRequest) {
  const token = request.cookies.get(ADMIN_SESSION_COOKIE)?.value;
  const session = await verifyAdminSessionToken(token);

  if (!session) {
    return NextResponse.json(
      { authenticated: false, user: null },
      { status: 200 }
    );
  }

  const ctx = await resolveTenantContext(request).catch(() => null);
  const tenantId = ctx?.tenant.id ?? session.tenantId ?? 'ten_abmato';

  return NextResponse.json(
    {
      authenticated: true,
      tenantId,
      email: session.email,
      role: session.role,
      exp: session.exp,
      user: {
        id: `session:${session.email}`,
        fullName: session.email.split('@')[0] || 'Staff User',
        email: session.email,
        role: session.role,
        location: 'ALL',
        isActive: true,
        createdAt: new Date(session.exp * 1000).toISOString(),
      },
    },
    { status: 200 }
  );
}

export async function DELETE(request: NextRequest) {
  const secure = isHttpsRequest(request.headers, request.nextUrl.protocol);
  const res = NextResponse.json(
    { authenticated: false, message: 'Signed out.' },
    { status: 200 }
  );
  clearAdminSessionCookies(res, { secure });
  return res;
}