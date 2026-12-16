import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { LocationName, StaffRole, StaffUser } from '@/types/booking';
import { createMySqlConnection } from '@/lib/db';
import { hasPermission } from '@/lib/rbac';
import { recordAuditLog } from '@/app/api/audit-logs/route';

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

function hashPassword(password: string): string {
  return crypto.createHash('sha256').update(password.trim()).digest('hex');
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
      const [rows] = await conn.execute(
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

      const row = rows[0] as Record<string, unknown>;
      const user: StaffUser = {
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

      return NextResponse.json({ user }, { status: 200 });
    } finally {
      await conn.end();
    }
  } catch {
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

    const body = (await request.json()) as {
      fullName?: string;
      email?: string;
      password?: string;
      role?: StaffRole;
      location?: LocationName | 'ALL';
      isActive?: boolean;
      actorEmail?: string;
      actorRole?: StaffRole;
    };

    const actorEmail = body.actorEmail?.trim() || 'anonymous@abmatos.com';
    const actorRole = body.actorRole;

    if (!hasPermission(actorRole, 'MANAGE_STAFF') || !actorRole) {
      recordAuditLog({
        actorEmail,
        actorRole: actorRole ?? 'SYSTEM',
        action: 'RBAC_DENIED_UPDATE_STAFF',
        entityType: 'STAFF',
        entityId: targetId,
        details: `Blocked staff update attempt by role ${actorRole ?? 'NONE'}.`,
      });
      return NextResponse.json(
        {
          error:
            'Forbidden: Only SUPER_ADMIN or ADMIN accounts can update staff users.',
        },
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
      const [existingRows] = await conn.execute(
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

      const current = existingRows[0] as Record<string, unknown>;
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

      const hasPasswordUpdate =
        typeof body.password === 'string' && body.password.trim().length > 0;
      let nextPasswordHash = String(current.password_hash ?? '');

      if (hasPasswordUpdate) {
        if (body.password!.trim().length < 6) {
          return NextResponse.json(
            { error: 'New password must be at least 6 characters.' },
            { status: 400 }
          );
        }
        nextPasswordHash = hashPassword(body.password!);
      }

      await conn.execute(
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
        actorRole,
        action: hasPasswordUpdate
          ? 'STAFF_PASSWORD_UPDATED'
          : 'STAFF_USER_UPDATED',
        entityType: 'STAFF',
        entityId: targetId,
        details: `Updated staff account ${nextEmail} (${nextRole} • ${nextLocation}).`,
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
        {
          message: 'Staff account updated.',
          user,
        },
        { status: 200 }
      );
    } finally {
      await conn.end();
    }
  } catch {
    return NextResponse.json(
      { error: 'Invalid staff update payload.' },
      { status: 400 }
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

    let actorEmail = 'anonymous@abmatos.com';
    let actorRole: StaffRole | undefined;

    try {
      const body = (await request.json()) as {
        actorEmail?: string;
        actorRole?: StaffRole;
      };
      if (body.actorEmail) actorEmail = body.actorEmail.trim();
      if (body.actorRole) actorRole = body.actorRole;
    } catch {
      // Allow DELETE without body
    }

    if (!hasPermission(actorRole, 'MANAGE_STAFF') || !actorRole) {
      return NextResponse.json(
        {
          error:
            'Forbidden: Only SUPER_ADMIN or ADMIN accounts can delete staff users.',
        },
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
      const [result] = await conn.execute(
        `DELETE FROM staff_users WHERE id = ?`,
        [targetId]
      );
      const affectedRows =
        typeof (result as { affectedRows?: number })?.affectedRows === 'number'
          ? (result as { affectedRows: number }).affectedRows
          : 0;

      if (affectedRows === 0) {
        return NextResponse.json(
          { error: 'Staff account not found.' },
          { status: 404 }
        );
      }

      recordAuditLog({
        actorEmail,
        actorRole,
        action: 'STAFF_USER_DELETED',
        entityType: 'STAFF',
        entityId: targetId,
        details: `Deleted staff account ${targetId}.`,
      });

      return NextResponse.json(
        { message: 'Staff account deleted.' },
        { status: 200 }
      );
    } finally {
      await conn.end();
    }
  } catch {
    return NextResponse.json(
      { error: 'Could not delete staff account.' },
      { status: 400 }
    );
  }
}