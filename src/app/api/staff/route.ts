import crypto from 'crypto';
import type { RowDataPacket } from 'mysql2/promise';
import { NextRequest, NextResponse } from 'next/server';
import { LocationName, StaffRole, StaffUser } from '@/types/booking';
import { createMySqlConnection } from '@/lib/db';
import { hasPermission } from '@/lib/rbac';
import { recordAuditLog } from '@/app/api/audit-logs/route';

interface StoredStaffUser {
  id: string;
  fullName: string;
  email: string;
  role: StaffRole;
  location: LocationName | 'ALL';
  isActive: boolean;
  createdAt: string;
  passwordHash: string;
}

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

function toPublicStaffUser(user: StoredStaffUser): StaffUser {
  return {
    id: user.id,
    fullName: user.fullName,
    email: user.email,
    role: user.role,
    location: user.location,
    isActive: user.isActive,
    createdAt: user.createdAt,
  };
}

function upsertInMemoryStaffUser(user: StoredStaffUser): void {
  const idx = staffStore.findIndex(
    (u) => u.id === user.id || u.email.toLowerCase() === user.email.toLowerCase()
  );
  if (idx >= 0) {
    staffStore[idx] = user;
  } else {
    staffStore.unshift(user);
  }
}

const staffStore: StoredStaffUser[] = [
  {
    id: 'STF-SUPER-001',
    fullName: 'Abmato Super Admin',
    email: 'superadmin@abmatos.com',
    role: 'SUPER_ADMIN',
    location: 'ALL',
    isActive: true,
    createdAt: '2026-12-12T00:00:00.000Z',
    passwordHash: hashPassword('AbmatoSuper@2026'),
  },
  {
    id: 'STF-REC-001',
    fullName: 'Front Desk Receptionist',
    email: 'reception@abmatos.com',
    role: 'RECEPTIONIST',
    location: 'ALL',
    isActive: true,
    createdAt: '2026-12-12T00:00:00.000Z',
    passwordHash: hashPassword('Reception@2026'),
  },
];

async function tryPersistStaffUserToMySql(
  user: StoredStaffUser
): Promise<boolean> {
  try {
    const conn = await createMySqlConnection();
    if (!conn) return false;

    try {
      await conn.execute(
        `INSERT INTO staff_users (
          id, full_name, email, password_hash, role, location, is_active
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          full_name = VALUES(full_name),
          email = VALUES(email),
          password_hash = VALUES(password_hash),
          role = VALUES(role),
          location = VALUES(location),
          is_active = VALUES(is_active)`,
        [
          user.id,
          user.fullName,
          user.email,
          user.passwordHash,
          user.role,
          user.location,
          user.isActive ? 1 : 0,
        ]
      );
      return true;
    } finally {
      await conn.end();
    }
  } catch (err) {
    console.error('[staff] tryPersistStaffUserToMySql failed:', err);
    return false;
  }
}

async function tryDeleteStaffUserFromMySql(id: string): Promise<boolean> {
  try {
    const conn = await createMySqlConnection();
    if (!conn) return false;

    try {
      await conn.execute(`DELETE FROM staff_users WHERE id = ?`, [id]);
      return true;
    } finally {
      await conn.end();
    }
  } catch (err) {
    console.error('[staff] tryDeleteStaffUserFromMySql failed:', err);
    return false;
  }
}

async function tryLoadStaffUsersFromMySql(): Promise<StoredStaffUser[] | null> {
  try {
    const conn = await createMySqlConnection();
    if (!conn) return null;

    try {
      const [rows] = await conn.execute<StaffUserRow[]>(
        `SELECT id, full_name, email, password_hash, role, location, is_active, created_at
         FROM staff_users
         ORDER BY created_at DESC`
      );
      if (!Array.isArray(rows) || rows.length === 0) return null;

      return rows.map((row) => ({
        id: String(row.id),
        fullName: String(row.full_name),
        email: String(row.email).trim().toLowerCase(),
        passwordHash: String(row.password_hash ?? ''),
        role: String(row.role) as StaffRole,
        location: String(row.location) as LocationName | 'ALL',
        isActive: Boolean(row.is_active),
        createdAt:
          row.created_at instanceof Date
            ? row.created_at.toISOString()
            : String(row.created_at),
      }));
    } finally {
      await conn.end();
    }
  } catch (err) {
    console.error('[staff] tryLoadStaffUsersFromMySql failed:', err);
    return null;
  }
}

export async function authenticateStaffCredentials(
  email: string,
  password: string
): Promise<StaffUser | null> {
  const cleanEmail = email.trim().toLowerCase();
  const targetHash = hashPassword(password);

  const dbUsers = await tryLoadStaffUsersFromMySql();
  if (dbUsers && dbUsers.length > 0) {
    for (const dbUser of dbUsers) {
      upsertInMemoryStaffUser(dbUser);
    }
    const dbMatch = dbUsers.find(
      (u) =>
        u.email.toLowerCase() === cleanEmail &&
        u.passwordHash === targetHash &&
        u.isActive
    );
    if (dbMatch) {
      return toPublicStaffUser(dbMatch);
    }
  }

  const memMatch = staffStore.find(
    (u) =>
      u.email.toLowerCase() === cleanEmail &&
      u.passwordHash === targetHash &&
      u.isActive
  );
  if (!memMatch) return null;
  return toPublicStaffUser(memMatch);
}

export async function GET() {
  const dbUsers = await tryLoadStaffUsersFromMySql();
  if (dbUsers && dbUsers.length > 0) {
    for (const dbUser of dbUsers) {
      upsertInMemoryStaffUser(dbUser);
    }
  }

  const safeUsers: StaffUser[] =
    dbUsers && dbUsers.length > 0
      ? dbUsers.map(toPublicStaffUser)
      : staffStore.map(toPublicStaffUser);

  return NextResponse.json(
    {
      count: safeUsers.length,
      users: safeUsers,
    },
    { status: 200 }
  );
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      fullName?: string;
      email?: string;
      password?: string;
      role?: StaffRole;
      location?: LocationName | 'ALL';
      actorEmail?: string;
      actorRole?: StaffRole;
    };

    const actorEmail = body.actorEmail?.trim() || 'anonymous@abmatos.com';
    const actorRole = body.actorRole;

    if (!hasPermission(actorRole, 'MANAGE_STAFF') || !actorRole) {
      recordAuditLog({
        actorEmail,
        actorRole: actorRole ?? 'SYSTEM',
        action: 'RBAC_DENIED_CREATE_STAFF',
        entityType: 'STAFF',
        entityId: body.email?.trim() || 'NEW_STAFF',
        details: `Blocked staff creation attempt by role ${actorRole ?? 'NONE'}.`,
      });
      return NextResponse.json(
        {
          error:
            'Forbidden: Only SUPER_ADMIN or ADMIN accounts can create staff users.',
        },
        { status: 403 }
      );
    }

    const verifiedRole: StaffRole = actorRole;

    const fullName = body.fullName?.trim() ?? '';
    const email = body.email?.trim().toLowerCase() ?? '';
    const password = body.password?.trim() ?? '';
    const role = body.role;
    const location = body.location ?? 'ALL';

    if (!fullName || !email || password.length < 6) {
      return NextResponse.json(
        {
          error:
            'Full name, email, and a password (min 6 chars) are required.',
        },
        { status: 400 }
      );
    }

    if (!role || !VALID_ROLES.includes(role)) {
      return NextResponse.json(
        { error: 'Invalid staff role selected.' },
        { status: 400 }
      );
    }

    if (!VALID_LOCATIONS.includes(location)) {
      return NextResponse.json(
        { error: 'Location must be ALL, Abuja, Lagos, or Ogbomoso.' },
        { status: 400 }
      );
    }

    const dbUsers = await tryLoadStaffUsersFromMySql();
    const existsInDb = dbUsers?.some((u) => u.email.toLowerCase() === email);
    const existsInMemory = staffStore.some(
      (u) => u.email.toLowerCase() === email
    );
    if (existsInDb || existsInMemory) {
      return NextResponse.json(
        { error: 'A staff account with that email already exists.' },
        { status: 409 }
      );
    }

    const newUser: StoredStaffUser = {
      id: `STF-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
      fullName,
      email,
      role,
      location,
      isActive: true,
      createdAt: new Date().toISOString(),
      passwordHash: hashPassword(password),
    };

    const persistedToDatabase = await tryPersistStaffUserToMySql(newUser);
    upsertInMemoryStaffUser(newUser);

    recordAuditLog({
      actorEmail,
      actorRole: verifiedRole,
      action: 'STAFF_USER_CREATED',
      entityType: 'STAFF',
      entityId: newUser.id,
      details: `Created ${role} account for ${fullName} (${email}) assigned to ${location}.`,
    });

    return NextResponse.json(
      {
        message: 'Staff user created.',
        persistedToDatabase,
        user: toPublicStaffUser(newUser),
      },
      { status: 201 }
    );
  } catch (err) {
    console.error('[staff] POST failed:', err);
    return NextResponse.json(
      { error: 'Invalid staff creation payload.' },
      { status: 400 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      id?: string;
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
      return NextResponse.json(
        {
          error:
            'Forbidden: Only SUPER_ADMIN or ADMIN accounts can update staff users.',
        },
        { status: 403 }
      );
    }

    const targetId = body.id?.trim() ?? '';
    if (!targetId) {
      return NextResponse.json(
        { error: 'Staff ID is required.' },
        { status: 400 }
      );
    }

    const dbUsers = await tryLoadStaffUsersFromMySql();
    if (dbUsers && dbUsers.length > 0) {
      for (const dbUser of dbUsers) {
        upsertInMemoryStaffUser(dbUser);
      }
    }

    const index = staffStore.findIndex((u) => u.id === targetId);
    if (index === -1) {
      return NextResponse.json(
        { error: 'Staff account not found.' },
        { status: 404 }
      );
    }

    const current = staffStore[index];
    const nextEmail = body.email
      ? body.email.trim().toLowerCase()
      : current.email.trim().toLowerCase();
    const nextRole =
      body.role && VALID_ROLES.includes(body.role) ? body.role : current.role;
    const nextLocation =
      body.location && VALID_LOCATIONS.includes(body.location)
        ? body.location
        : current.location;

    let nextPasswordHash = current.passwordHash;
    if (typeof body.password === 'string' && body.password.trim().length > 0) {
      if (body.password.trim().length < 6) {
        return NextResponse.json(
          { error: 'New password must be at least 6 characters.' },
          { status: 400 }
        );
      }
      nextPasswordHash = hashPassword(body.password.trim());
    }

    const updatedUser: StoredStaffUser = {
      ...current,
      fullName:
        typeof body.fullName === 'string' && body.fullName.trim()
          ? body.fullName.trim()
          : current.fullName,
      email: nextEmail,
      role: nextRole,
      location: nextLocation,
      isActive:
        typeof body.isActive === 'boolean' ? body.isActive : current.isActive,
      passwordHash: nextPasswordHash,
    };

    staffStore[index] = updatedUser;
    const persistedToDatabase = await tryPersistStaffUserToMySql(updatedUser);

    recordAuditLog({
      actorEmail,
      actorRole,
      action:
        typeof body.password === 'string' && body.password.trim().length > 0
          ? 'STAFF_PASSWORD_UPDATED'
          : 'STAFF_USER_UPDATED',
      entityType: 'STAFF',
      entityId: updatedUser.id,
      details: `Updated staff account ${updatedUser.email} (${updatedUser.role} • ${updatedUser.location}).`,
    });

    return NextResponse.json(
      {
        message: 'Staff user updated.',
        persistedToDatabase,
        user: toPublicStaffUser(updatedUser),
      },
      { status: 200 }
    );
  } catch (err) {
    console.error('[staff] PATCH failed:', err);
    return NextResponse.json(
      { error: 'Invalid staff update payload.' },
      { status: 400 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    let targetId = searchParams.get('id')?.trim() ?? '';
    let actorEmail = 'anonymous@abmatos.com';
    let actorRole: StaffRole | undefined;

    try {
      const body = (await request.json()) as {
        id?: string;
        actorEmail?: string;
        actorRole?: StaffRole;
      };
      if (!targetId && body.id) {
        targetId = body.id.trim();
      }
      if (body.actorEmail) actorEmail = body.actorEmail.trim();
      if (body.actorRole) actorRole = body.actorRole;
    } catch {
      // Allow query-only DELETE requests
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

    if (!targetId) {
      return NextResponse.json(
        { error: 'Staff ID is required.' },
        { status: 400 }
      );
    }

    const dbUsers = await tryLoadStaffUsersFromMySql();
    if (dbUsers && dbUsers.length > 0) {
      for (const dbUser of dbUsers) {
        upsertInMemoryStaffUser(dbUser);
      }
    }

    const idx = staffStore.findIndex((u) => u.id === targetId);
    if (idx !== -1) {
      staffStore.splice(idx, 1);
    }
    await tryDeleteStaffUserFromMySql(targetId);

    recordAuditLog({
      actorEmail,
      actorRole,
      action: 'STAFF_USER_DELETED',
      entityType: 'STAFF',
      entityId: targetId,
      details: `Deleted staff account ${targetId}.`,
    });

    return NextResponse.json({ message: 'Staff user deleted.' }, { status: 200 });
  } catch (err) {
    console.error('[staff] DELETE failed:', err);
    return NextResponse.json(
      { error: 'Could not delete staff user.' },
      { status: 400 }
    );
  }
}