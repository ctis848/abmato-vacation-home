import { NextRequest, NextResponse } from 'next/server';
import { authenticateStaffCredentials } from '@/app/api/staff/route';
import { recordAuditLog } from '@/app/api/audit-logs/route';
import {
  ADMIN_SESSION_COOKIE,
  signAdminSessionToken,
} from '@/lib/pms/adminAuth';

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      email?: string;
      password?: string;
    };

    const email = body.email?.trim().toLowerCase() ?? '';
    const password = body.password ?? '';

    if (!email || !password) {
      return NextResponse.json(
        { error: 'Email and password are required.' },
        { status: 400 }
      );
    }

    const user = await authenticateStaffCredentials(email, password);
    if (!user) {
      recordAuditLog({
        actorEmail: email,
        actorRole: 'SYSTEM',
        action: 'STAFF_LOGIN_FAILED',
        entityType: 'AUTH',
        entityId: email,
        details: `Failed login attempt for ${email}.`,
      });
      return NextResponse.json(
        { error: 'Invalid email, password, or inactive account.' },
        { status: 401 }
      );
    }

    recordAuditLog({
      actorEmail: user.email,
      actorRole: user.role,
      action: 'STAFF_LOGIN_SUCCESS',
      entityType: 'AUTH',
      entityId: user.id,
      details: `${user.fullName} (${user.role}) logged into Abmato portal.`,
    });

    const response = NextResponse.json(
      {
        authenticated: true,
        user,
      },
      { status: 200 }
    );

    const token = await signAdminSessionToken({
      email: user.email,
      role: user.role,
    });

    if (token) {
      response.cookies.set(ADMIN_SESSION_COOKIE, token, {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        path: '/',
        maxAge: 60 * 60 * 12,
      });
    }

    return response;
  } catch {
    return NextResponse.json(
      { error: 'Invalid login payload.' },
      { status: 400 }
    );
  }
}