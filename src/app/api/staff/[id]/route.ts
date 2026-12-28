import crypto from 'crypto';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { NextRequest, NextResponse } from 'next/server';
import { LocationName, StaffRole, StaffUser } from '@/types/booking';
import { createMySqlConnection } from '@/lib/db';
import { hasPermission } from '@/lib/rbac';
import { recordAuditLog } from '@/app/api/audit-logs/route';
import {
  ADMIN_SESSION_COOKIE,
  verifyAdminSessionToken,
} from '@/lib/pms/adminAuth';
import {
  isActiveTenantBranch,
  resolveTenantContext,
} from '@/lib/tenant-context';

const DEFAULT_TENANT_ID = 'ten_abmato';

interface StaffUserRow extends RowDataPacket {
  id: string;
  tenant_id: string | null;
  full_name: string;
  email: string;
  password_hash: string | null;
  role: string;
  location: string;
  is_active: number | boolean;
  created_at: Date | string;
}

const VALID_ROLES: StaffRole[] = [
  'SUPER_ADMIN',
  'ADMIN',
  'CEO',
  'MANAGER',
  'ACCOUNTANT',
  'AUDIT',
  'RECEPTIONIST',
  'KITCHEN_BAR_STAFF',
  'HOUSEKEEPING',
];

function hashPassword(password: string): string {
  const clean = password.trim();
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(clean, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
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
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const token = request.cookies.get(ADMIN_SESSION_COOKIE)?.value;
  const session = await verifyAdminSessionToken(token);
  if (!session) {
    return NextResponse.json(
      { error: 'Unauthorized: valid staff session required.' },
      { status: 401 }
    );
  }

  const sessionRole = session.role as StaffRole;
  if (
    sessionRole !== 'SUPER_ADMIN' &&
    !hasPermission(sessionRole, 'MANAGE_STAFF')
  ) {
    return NextResponse.json(
      { error: 'Forbidden: insufficient privileges to view staff users.' },
      { status: 403 }
    );
  }

  const ctx = await resolveTenantContext(request);
  const tenantId = ctx?.tenant.id ?? DEFAULT_TENANT_ID;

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
        `SELECT id, tenant_id, full_name, email, role, location, is_active, created_at
         FROM staff_users
         WHERE tenant_id = ? AND id = ?
         LIMIT 1`,
        [tenantId, targetId]
      );

      if (!Array.isArray(rows) || rows.length === 0) {
        return NextResponse.json(
          { error: 'Staff account not found.' },
          { status: 404 }
        );
      }

      return NextResponse.json(
        { tenantId, user: toPublicStaffUser(rows[0]) },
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
    const token = request.cookies.get(ADMIN_SESSION_COOKIE)?.value;
    const session = await verifyAdminSessionToken(token);
    if (!session) {
      return NextResponse.json(
        { error: 'Unauthorized: valid staff session required.' },
        { status: 401 }
      );
    }

    const actorEmail = session.email;
    const actorRole = session.role as StaffRole;
    const ctx = await resolveTenantContext(request);
    const tenantId = ctx?.tenant.id ?? DEFAULT_TENANT_ID;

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
    };

    try {
      body = (await request.json()) as typeof body;
    } catch {
      return NextResponse.json(
        { error: 'Invalid JSON request body.' },
        { status: 400 }
      );
    }

    if (actorRole !== 'SUPER_ADMIN' && !hasPermission(actorRole, 'MANAGE_STAFF')) {
      recordAuditLog({
        tenantId,
        actorEmail,
        actorRole,
        action: 'RBAC_DENIED_UPDATE_STAFF',
        entityType: 'STAFF',
        entityId: targetId,
        details: `[tenant:${tenantId}] Blocked staff update attempt by role ${actorRole}.`,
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
        `SELECT id, tenant_id, full_name, email, password_hash, role, location, is_active, created_at
         FROM staff_users
         WHERE tenant_id = ? AND id = ?
         LIMIT 1`,
        [tenantId, targetId]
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
      const nextLocation = (
        body.location ?? String(current.location)
      ) as LocationName | 'ALL';

      if (nextLocation !== 'ALL' && !(await isActiveTenantBranch(tenantId, nextLocation))) {
        return NextResponse.json(
          { error: `Location "${nextLocation}" is not an active branch for ${tenantId}.` },
          { status: 400 }
        );
      }

      const nextIsActive =
        typeof body.isActive === 'boolean'
          ? body.isActive
          : Boolean(current.is_active);

      const [conflictRows] = await conn.execute<RowDataPacket[]>(
        `SELECT id FROM staff_users WHERE tenant_id = ? AND LOWER(email) = ? AND id <> ? LIMIT 1`,
        [tenantId, nextEmail, targetId]
      );
      if (Array.isArray(conflictRows) && conflictRows.length > 0) {
        return NextResponse.json(
          { error: 'Another staff account already uses that email in this tenant.' },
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
         WHERE tenant_id = ? AND id = ?`,
        [
          nextFullName,
          nextEmail,
          nextPasswordHash,
          nextRole,
          nextLocation,
          nextIsActive ? 1 : 0,
          tenantId,
          targetId,
        ]
      );

      recordAuditLog({
        tenantId,
        actorEmail,
        actorRole,
        action: hasPasswordUpdate
          ? 'STAFF_PASSWORD_UPDATED'
          : 'STAFF_USER_UPDATED',
        entityType: 'STAFF',
        entityId: targetId,
        details: hasPasswordUpdate
          ? `[tenant:${tenantId}] Updated password for staff account ${nextEmail}.`
          : `[tenant:${tenantId}] Updated staff account ${nextEmail} (${nextRole} • ${nextLocation}).`,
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
        { tenantId, message: 'Staff account updated.', user },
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
    const token = request.cookies.get(ADMIN_SESSION_COOKIE)?.value;
    const session = await verifyAdminSessionToken(token);
    if (!session) {
      return NextResponse.json(
        { error: 'Unauthorized: valid staff session required.' },
        { status: 401 }
      );
    }

    const actorEmail = session.email;
    const actorRole = session.role as StaffRole;
    const ctx = await resolveTenantContext(request);
    const tenantId = ctx?.tenant.id ?? DEFAULT_TENANT_ID;

    const { id } = await context.params;
    const targetId = decodeURIComponent(id).trim();
    if (!targetId) {
      return NextResponse.json(
        { error: 'Staff ID is required.' },
        { status: 400 }
      );
    }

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
        `SELECT id, email FROM staff_users WHERE tenant_id = ? AND id = ? LIMIT 1`,
        [tenantId, targetId]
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
        `DELETE FROM staff_users WHERE tenant_id = ? AND id = ?`,
        [tenantId, targetId]
      );
      if ((result.affectedRows ?? 0) === 0) {
        return NextResponse.json(
          { error: 'Staff account not found.' },
          { status: 404 }
        );
      }

      recordAuditLog({
        tenantId,
        actorEmail,
        actorRole,
        action: 'STAFF_USER_DELETED',
        entityType: 'STAFF',
        entityId: targetId,
        details: `[tenant:${tenantId}] Deleted staff account ${targetEmail}.`,
      });

      return NextResponse.json(
        { tenantId, message: 'Staff account deleted.' },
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