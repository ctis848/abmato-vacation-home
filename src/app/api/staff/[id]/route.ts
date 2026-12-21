import crypto from 'crypto';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { NextRequest, NextResponse } from 'next/server';
import { LocationName, StaffRole, StaffUser } from '@/types/booking';
import { createMySqlConnection } from '@/lib/db';
import { hasPermission } from '@/lib/rbac';
import { recordAuditLog } from '@/app/api/audit-logs/route';

interface StaffUserRow extends RowDataPacket {
  id: string;
  full_name: string;
  email: string;
  password_hash: string | null;
  role: string;
  location: string;
  is_active: number | boolean;
  created_at: Date | string;
}

interface SessionPayload {
  email: string;
  role: StaffRole;
  exp: number;
}

const VALID_ROLES: StaffRole[] = [
  'SUPER_ADMIN',
  'ADMIN',
  'RECEPTIONIST',
  'KITCHEN_BAR_STAFF',
  'HOUSEKEEPING',
];

const VALID_LOCATIONS: Array<LocationName | 'ALL'> = [
  'ALL',
  'Abuja',
  'Lagos',
  'Ogbomoso',
];

const SESSION_COOKIE_NAMES = ['abmato_staff_session', 'staff_session'];
const AUTH_SECRET =
  process.env.STAFF_SESSION_SECRET ||
  process.env.NEXTAUTH_SECRET ||
  crypto.createHash('sha256').update('abmato-pms-local-dev-secret').digest('hex');

function hashPassword(password: string): string {
  const clean = password.trim();
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(clean, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

function verifySignedSessionToken(token: string): SessionPayload | null {
  const dotIdx = token.lastIndexOf('.');
  if (dotIdx <= 0) return null;
  const encoded = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);

  const expectedSig = crypto
    .createHmac('sha256', AUTH_SECRET)
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as SessionPayload;
    if (!parsed?.email || !parsed?.role || typeof parsed.exp !== 'number') {
      return null;
    }
    if (Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

function resolveActor(
  request: NextRequest,
  body?: { actorEmail?: string; actorRole?: StaffRole }
): { actorEmail: string; actorRole?: StaffRole; authenticated: boolean } {
  for (const cookieName of SESSION_COOKIE_NAMES) {
    const rawCookie = request.cookies.get(cookieName)?.value;
    if (!rawCookie) continue;
    const verified = verifySignedSessionToken(rawCookie);
    if (verified) {
      return {
        actorEmail: verified.email.trim().toLowerCase(),
        actorRole: verified.role,
        authenticated: true,
      };
    }
  }

  return {
    actorEmail: body?.actorEmail?.trim().toLowerCase() || 'anonymous@abmatos.com',
    actorRole: body?.actorRole,
    authenticated: false,
  };
}

function toPublicStaffUser(row: StaffUserRow): StaffUser {
  return {
    id: String(row.id),
    fullName: String(row.full_name),
    email: String(row.email).trim().toLowerCase(),
    role: String(row.role) as StaffRole,
    location: String(row.location) as LocationName | 'ALL',
    isActive: Boolean(row.is_active),
    createdAt:
      row.created_at instanceof Date
        ? row.created_at.toISOString()
        : String(row.created_at),
  };
}

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const targetId = decodeURIComponent(id).trim();

  if (!targetId) {
    return NextResponse.json({ error: 'Staff ID is required.' }, { status: 400 });
  }

  try {
    const conn = await createMySqlConnection();
    if (!conn) {
      return NextResponse.json(
        { error: 'Database connection unavailable.' },
        { status: 503 }
      );
    }

    try {
      const [rows] = await conn.execute<StaffUserRow[]>(
        `SELECT id, full_name, email, role, location, is_active, created_at
         FROM staff_users
         WHERE id = ?
         LIMIT 1`,
        [targetId]
      );

      if (!Array.isArray(rows) || rows.length === 0) {
        return NextResponse.json(
          { error: 'Staff account not found.' },
          { status: 404 }
        );
      }

      return NextResponse.json(
        { user: toPublicStaffUser(rows[0]) },
        { status: 200 }
      );
    } finally {
      await conn.end();
    }
  } catch (err) {
    console.error('[staff/[id]] GET failed:', err);
    return NextResponse.json(
      { error: 'Failed to retrieve staff account.' },
      { status: 500 }
    );
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const targetId = decodeURIComponent(id).trim();

    if (!targetId) {
      return NextResponse.json(
        { error: 'Staff ID is required.' },
        { status: 400 }
      );
    }

    let body: {
      fullName?: string;
      email?: string;
      password?: string;
      role?: StaffRole;
      location?: LocationName | 'ALL';
      isActive?: boolean;
      actorEmail?: string;
      actorRole?: StaffRole;
    };

    try {
      body = (await request.json()) as typeof body;
    } catch {
      return NextResponse.json(
        { error: 'Invalid JSON request body.' },
        { status: 400 }
      );
    }

    const { actorEmail, actorRole } = resolveActor(request, body);

    if (actorRole !== 'SUPER_ADMIN' && !hasPermission(actorRole, 'MANAGE_STAFF')) {
      recordAuditLog({
        actorEmail,
        actorRole: actorRole ?? 'SYSTEM',
        action: 'RBAC_DENIED_UPDATE_STAFF',
        entityType: 'STAFF',
        entityId: targetId,
        details: `Blocked staff update attempt by role ${actorRole ?? 'NONE'}.`,
      });
      return NextResponse.json(
        { error: 'Forbidden: Only SUPER_ADMIN accounts can update staff users.' },
        { status: 403 }
      );
    }

    const conn = await createMySqlConnection();
    if (!conn) {
      return NextResponse.json(
        { error: 'Database connection unavailable.' },
        { status: 503 }
      );
    }

    try {
      const [existingRows] = await conn.execute<StaffUserRow[]>(
        `SELECT id, full_name, email, password_hash, role, location, is_active, created_at
         FROM staff_users
         WHERE id = ?
         LIMIT 1`,
        [targetId]
      );

      if (!Array.isArray(existingRows) || existingRows.length === 0) {
        return NextResponse.json(
          { error: 'Staff account not found.' },
          { status: 404 }
        );
      }

      const current = existingRows[0];
      const nextFullName =
        typeof body.fullName === 'string' && body.fullName.trim()
          ? body.fullName.trim()
          : String(current.full_name);
      const nextEmail =
        typeof body.email === 'string' && body.email.trim()
          ? body.email.trim().toLowerCase()
          : String(current.email).trim().toLowerCase();
      const nextRole =
        body.role && VALID_ROLES.includes(body.role)
          ? body.role
          : (String(current.role) as StaffRole);
      const nextLocation =
        body.location && VALID_LOCATIONS.includes(body.location)
          ? body.location
          : (String(current.location) as LocationName | 'ALL');
      const nextIsActive =
        typeof body.isActive === 'boolean'
          ? body.isActive
          : Boolean(current.is_active);

      const [conflictRows] = await conn.execute<RowDataPacket[]>(
        `SELECT id FROM staff_users WHERE LOWER(email) = ? AND id <> ? LIMIT 1`,
        [nextEmail, targetId]
      );
      if (Array.isArray(conflictRows) && conflictRows.length > 0) {
        return NextResponse.json(
          { error: 'Another staff account already uses that email.' },
          { status: 409 }
        );
      }

      const hasPasswordUpdate =
        typeof body.password === 'string' && body.password.trim().length > 0;
      let nextPasswordHash = String(current.password_hash ?? '');

      if (hasPasswordUpdate) {
        if (body.password!.trim().length < 8) {
          return NextResponse.json(
            { error: 'New password must be at least 8 characters.' },
            { status: 400 }
          );
        }
        nextPasswordHash = hashPassword(body.password!);
      }

      await conn.execute<ResultSetHeader>(
        `UPDATE staff_users
         SET full_name = ?,
             email = ?,
             password_hash = ?,
             role = ?,
             location = ?,
             is_active = ?
         WHERE id = ?`,
        [
          nextFullName,
          nextEmail,
          nextPasswordHash,
          nextRole,
          nextLocation,
          nextIsActive ? 1 : 0,
          targetId,
        ]
      );

      recordAuditLog({
        actorEmail,
        actorRole: actorRole!,
        action: hasPasswordUpdate
          ? 'STAFF_PASSWORD_UPDATED'
          : 'STAFF_USER_UPDATED',
        entityType: 'STAFF',
        entityId: targetId,
        details: hasPasswordUpdate
          ? `Updated password for staff account ${nextEmail}.`
          : `Updated staff account ${nextEmail} (${nextRole} • ${nextLocation}).`,
      });

      const user: StaffUser = {
        id: targetId,
        fullName: nextFullName,
        email: nextEmail,
        role: nextRole,
        location: nextLocation,
        isActive: nextIsActive,
        createdAt:
          current.created_at instanceof Date
            ? current.created_at.toISOString()
            : String(current.created_at),
      };

      return NextResponse.json(
        { message: 'Staff account updated.', user },
        { status: 200 }
      );
    } finally {
      await conn.end();
    }
  } catch (err) {
    console.error('[staff/[id]] PATCH failed:', err);
    return NextResponse.json(
      { error: 'Failed to update staff account.' },
      { status: 500 }
    );
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const targetId = decodeURIComponent(id).trim();

    if (!targetId) {
      return NextResponse.json(
        { error: 'Staff ID is required.' },
        { status: 400 }
      );
    }

    let body: { actorEmail?: string; actorRole?: StaffRole } | undefined;
    try {
      body = (await request.json()) as {
        actorEmail?: string;
        actorRole?: StaffRole;
      };
    } catch {
      body = undefined;
    }

    const { actorEmail, actorRole } = resolveActor(request, body);

    if (actorRole !== 'SUPER_ADMIN' && !hasPermission(actorRole, 'MANAGE_STAFF')) {
      return NextResponse.json(
        { error: 'Forbidden: Only SUPER_ADMIN accounts can delete staff users.' },
        { status: 403 }
      );
    }

    const conn = await createMySqlConnection();
    if (!conn) {
      return NextResponse.json(
        { error: 'Database connection unavailable.' },
        { status: 503 }
      );
    }

    try {
      const [existingRows] = await conn.execute<StaffUserRow[]>(
        `SELECT id, email FROM staff_users WHERE id = ? LIMIT 1`,
        [targetId]
      );
      if (!Array.isArray(existingRows) || existingRows.length === 0) {
        return NextResponse.json(
          { error: 'Staff account not found.' },
          { status: 404 }
        );
      }

      const targetEmail = String(existingRows[0].email).trim().toLowerCase();
      if (targetEmail === actorEmail.toLowerCase()) {
        return NextResponse.json(
          { error: 'You cannot delete the currently signed-in Super Admin account.' },
          { status: 400 }
        );
      }

      const [result] = await conn.execute<ResultSetHeader>(
        `DELETE FROM staff_users WHERE id = ?`,
        [targetId]
      );
      if ((result.affectedRows ?? 0) === 0) {
        return NextResponse.json(
          { error: 'Staff account not found.' },
          { status: 404 }
        );
      }

      recordAuditLog({
        actorEmail,
        actorRole: actorRole!,
        action: 'STAFF_USER_DELETED',
        entityType: 'STAFF',
        entityId: targetId,
        details: `Deleted staff account ${targetEmail}.`,
      });

      return NextResponse.json(
        { message: 'Staff account deleted.' },
        { status: 200 }
      );
    } finally {
      await conn.end();
    }
  } catch (err) {
    console.error('[staff/[id]] DELETE failed:', err);
    return NextResponse.json(
      { error: 'Could not delete staff account.' },
      { status: 500 }
    );
  }
}