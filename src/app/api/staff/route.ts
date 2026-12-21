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

const STAFF_CACHE_TTL_MS = 10_000;
const MYSQL_READ_BUDGET_MS = 6_000;
const SESSION_COOKIE_NAMES = ['abmato_staff_session', 'staff_session'];
const AUTH_SECRET =
  process.env.STAFF_SESSION_SECRET ||
  process.env.NEXTAUTH_SECRET ||
  crypto.createHash('sha256').update('abmato-pms-local-dev-secret').digest('hex');

let cachedStaffUsers: StoredStaffUser[] | null = null;
let cachedStaffExpiresAt = 0;
let inFlightStaffLoad: Promise<StoredStaffUser[] | null> | null = null;

function legacySha256(password: string): string {
  return crypto.createHash('sha256').update(password.trim()).digest('hex');
}

function hashPassword(password: string): string {
  const clean = password.trim();
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(clean, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const clean = password.trim();
  if (!storedHash) return false;

  if (storedHash.startsWith('scrypt:')) {
    const parts = storedHash.split(':');
    if (parts.length !== 3) return false;
    const [, salt, expectedHex] = parts;
    const derived = crypto.scryptSync(clean, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  }

  // Legacy SHA-256 compatibility for pre-existing rows
  const candidateHex = legacySha256(clean);
  const candidate = Buffer.from(candidateHex, 'hex');
  const expected = Buffer.from(storedHash, 'hex');
  if (candidate.length !== expected.length) return false;
  return crypto.timingSafeEqual(candidate, expected);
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

function invalidateStaffCache(): void {
  cachedStaffExpiresAt = 0;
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

  const fallbackEmail = body?.actorEmail?.trim().toLowerCase() || 'anonymous@abmatos.com';
  return {
    actorEmail: fallbackEmail,
    actorRole: body?.actorRole,
    authenticated: false,
  };
}

async function tryPersistStaffUserToMySql(user: StoredStaffUser): Promise<boolean> {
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
      invalidateStaffCache();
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
      const [result] = await conn.execute(`DELETE FROM staff_users WHERE id = ?`, [id]);
      invalidateStaffCache();
      const affected = (result as { affectedRows?: number })?.affectedRows ?? 0;
      return affected > 0;
    } finally {
      await conn.end();
    }
  } catch (err) {
    console.error('[staff] tryDeleteStaffUserFromMySql failed:', err);
    return false;
  }
}

async function queryStaffUsersFromMySql(): Promise<StoredStaffUser[] | null> {
  const conn = await createMySqlConnection();
  if (!conn) return null;

  try {
    const [rows] = await conn.execute<StaffUserRow[]>(
      `SELECT id, full_name, email, password_hash, role, location, is_active, created_at
       FROM staff_users
       ORDER BY created_at DESC`
    );
    if (!Array.isArray(rows) || rows.length === 0) {
      return null;
    }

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
}

async function tryLoadStaffUsersFromMySql(
  forceRefresh = false,
  budgetMs = MYSQL_READ_BUDGET_MS
): Promise<StoredStaffUser[] | null> {
  const now = Date.now();
  if (!forceRefresh && cachedStaffUsers && now < cachedStaffExpiresAt) {
    return cachedStaffUsers;
  }

  if (!inFlightStaffLoad) {
    inFlightStaffLoad = queryStaffUsersFromMySql()
      .then((mapped) => {
        const expiresAt = Date.now() + STAFF_CACHE_TTL_MS;
        if (mapped && mapped.length > 0) {
          cachedStaffUsers = mapped;
          cachedStaffExpiresAt = expiresAt;
          for (const user of mapped) {
            upsertInMemoryStaffUser(user);
          }
          return mapped;
        }
        cachedStaffUsers = null;
        cachedStaffExpiresAt = expiresAt;
        return null;
      })
      .catch((err) => {
        console.error('[staff] tryLoadStaffUsersFromMySql failed:', err);
        return cachedStaffUsers;
      })
      .finally(() => {
        inFlightStaffLoad = null;
      });
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      inFlightStaffLoad,
      new Promise<StoredStaffUser[] | null>((resolve) => {
        timer = setTimeout(() => resolve(cachedStaffUsers), budgetMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function authenticateStaffCredentials(
  email: string,
  password: string
): Promise<StaffUser | null> {
  const cleanEmail = email.trim().toLowerCase();

  const dbUsers = await tryLoadStaffUsersFromMySql();
  if (dbUsers && dbUsers.length > 0) {
    const dbMatch = dbUsers.find(
      (u) => u.email.toLowerCase() === cleanEmail && u.isActive
    );
    if (dbMatch && verifyPassword(password, dbMatch.passwordHash)) {
      return toPublicStaffUser(dbMatch);
    }
  }

  const memMatch = staffStore.find(
    (u) => u.email.toLowerCase() === cleanEmail && u.isActive
  );
  if (!memMatch || !verifyPassword(password, memMatch.passwordHash)) {
    return null;
  }
  return toPublicStaffUser(memMatch);
}

export async function GET() {
  const dbUsers = await tryLoadStaffUsersFromMySql();

  const usersByKey = new Map<string, StoredStaffUser>();
  for (const memUser of staffStore) {
    usersByKey.set(memUser.email.toLowerCase(), memUser);
  }
  if (dbUsers && dbUsers.length > 0) {
    for (const dbUser of dbUsers) {
      usersByKey.set(dbUser.email.toLowerCase(), dbUser);
    }
  }

  const safeUsers: StaffUser[] = Array.from(usersByKey.values()).map(toPublicStaffUser);

  return NextResponse.json(
    {
      count: safeUsers.length,
      users: safeUsers,
      source: dbUsers && dbUsers.length > 0 ? 'mysql' : 'memory_fallback',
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
      isActive?: boolean;
      actorEmail?: string;
      actorRole?: StaffRole;
    };

    const { actorEmail, actorRole } = resolveActor(request, body);

    if (actorRole !== 'SUPER_ADMIN' && !hasPermission(actorRole, 'MANAGE_STAFF')) {
      recordAuditLog({
        actorEmail,
        actorRole: actorRole ?? 'SYSTEM',
        action: 'RBAC_DENIED_CREATE_STAFF',
        entityType: 'STAFF',
        entityId: body.email?.trim() || 'NEW_STAFF',
        details: `Blocked staff creation attempt by role ${actorRole ?? 'NONE'}.`,
      });
      return NextResponse.json(
        { error: 'Forbidden: Only SUPER_ADMIN accounts can create staff users.' },
        { status: 403 }
      );
    }

    const fullName = body.fullName?.trim() ?? '';
    const email = body.email?.trim().toLowerCase() ?? '';
    const password = body.password?.trim() ?? '';
    const role = body.role;
    const location = body.location ?? 'ALL';

    if (!fullName || !email || password.length < 8) {
      return NextResponse.json(
        { error: 'Full name, email, and a password (min 8 chars) are required.' },
        { status: 400 }
      );
    }

    if (!role || !VALID_ROLES.includes(role)) {
      return NextResponse.json({ error: 'Invalid staff role selected.' }, { status: 400 });
    }

    if (!VALID_LOCATIONS.includes(location)) {
      return NextResponse.json(
        { error: 'Location must be ALL, Abuja, Lagos, or Ogbomoso.' },
        { status: 400 }
      );
    }

    const dbUsers = await tryLoadStaffUsersFromMySql();
    const existsInDb = dbUsers?.some((u) => u.email.toLowerCase() === email);
    const existsInMemory = staffStore.some((u) => u.email.toLowerCase() === email);
    if (existsInDb || existsInMemory) {
      return NextResponse.json(
        { error: 'A staff account with that email already exists.' },
        { status: 409 }
      );
    }

    const newUser: StoredStaffUser = {
      id: `STF-${Date.now()}-${crypto.randomInt(100, 999)}`,
      fullName,
      email,
      role,
      location,
      isActive: body.isActive !== false,
      createdAt: new Date().toISOString(),
      passwordHash: hashPassword(password),
    };

    const persistedToDatabase = await tryPersistStaffUserToMySql(newUser);
    upsertInMemoryStaffUser(newUser);

    recordAuditLog({
      actorEmail,
      actorRole: actorRole!,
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
    return NextResponse.json({ error: 'Invalid staff creation payload.' }, { status: 400 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      id?: string;
      userId?: string;
      targetEmail?: string;
      action?: 'UPDATE_PROFILE' | 'CHANGE_PASSWORD';
      fullName?: string;
      email?: string;
      password?: string;
      role?: StaffRole;
      location?: LocationName | 'ALL';
      isActive?: boolean;
      actorEmail?: string;
      actorRole?: StaffRole;
    };

    const { actorEmail, actorRole } = resolveActor(request, body);

    if (actorRole !== 'SUPER_ADMIN' && !hasPermission(actorRole, 'MANAGE_STAFF')) {
      return NextResponse.json(
        { error: 'Forbidden: Only SUPER_ADMIN accounts can update staff users.' },
        { status: 403 }
      );
    }

    const targetId = (body.id || body.userId || '').trim();
    const targetEmail = body.targetEmail?.trim().toLowerCase() ?? '';
    if (!targetId && !targetEmail) {
      return NextResponse.json({ error: 'Staff ID or email is required.' }, { status: 400 });
    }

    await tryLoadStaffUsersFromMySql();

    const index = staffStore.findIndex(
      (u) =>
        (targetId && u.id === targetId) ||
        (targetEmail && u.email.toLowerCase() === targetEmail)
    );
    if (index === -1) {
      return NextResponse.json({ error: 'Staff account not found.' }, { status: 404 });
    }

    const current = staffStore[index];
    const nextEmail = body.email
      ? body.email.trim().toLowerCase()
      : current.email.trim().toLowerCase();

    const emailTaken = staffStore.some(
      (u, idx) => idx !== index && u.email.toLowerCase() === nextEmail
    );
    if (emailTaken) {
      return NextResponse.json(
        { error: 'Another staff account already uses that email.' },
        { status: 409 }
      );
    }

    const nextRole =
      body.role && VALID_ROLES.includes(body.role) ? body.role : current.role;
    const nextLocation =
      body.location && VALID_LOCATIONS.includes(body.location)
        ? body.location
        : current.location;

    let passwordChanged = false;
    let nextPasswordHash = current.passwordHash;
    if (typeof body.password === 'string' && body.password.trim().length > 0) {
      if (body.password.trim().length < 8) {
        return NextResponse.json(
          { error: 'New password must be at least 8 characters.' },
          { status: 400 }
        );
      }
      nextPasswordHash = hashPassword(body.password.trim());
      passwordChanged = true;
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
      isActive: typeof body.isActive === 'boolean' ? body.isActive : current.isActive,
      passwordHash: nextPasswordHash,
    };

    staffStore[index] = updatedUser;
    const persistedToDatabase = await tryPersistStaffUserToMySql(updatedUser);

    recordAuditLog({
      actorEmail,
      actorRole: actorRole!,
      action: passwordChanged ? 'STAFF_PASSWORD_UPDATED' : 'STAFF_USER_UPDATED',
      entityType: 'STAFF',
      entityId: updatedUser.id,
      details: passwordChanged
        ? `Updated password for staff account ${updatedUser.email}.`
        : `Updated staff account ${updatedUser.email} (${updatedUser.role} • ${updatedUser.location}).`,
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
    return NextResponse.json({ error: 'Invalid staff update payload.' }, { status: 400 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    let targetId = searchParams.get('id')?.trim() ?? '';
    let bodyActorEmail: string | undefined;
    let bodyActorRole: StaffRole | undefined;

    try {
      const body = (await request.json()) as {
        id?: string;
        actorEmail?: string;
        actorRole?: StaffRole;
      };
      if (!targetId && body.id) targetId = body.id.trim();
      bodyActorEmail = body.actorEmail;
      bodyActorRole = body.actorRole;
    } catch {
      // Allow query-only DELETE requests
    }

    const { actorEmail, actorRole } = resolveActor(request, {
      actorEmail: bodyActorEmail,
      actorRole: bodyActorRole,
    });

    if (actorRole !== 'SUPER_ADMIN' && !hasPermission(actorRole, 'MANAGE_STAFF')) {
      return NextResponse.json(
        { error: 'Forbidden: Only SUPER_ADMIN accounts can delete staff users.' },
        { status: 403 }
      );
    }

    if (!targetId) {
      return NextResponse.json({ error: 'Staff ID is required.' }, { status: 400 });
    }

    await tryLoadStaffUsersFromMySql();

    const targetUser = staffStore.find((u) => u.id === targetId);
    if (targetUser && targetUser.email.toLowerCase() === actorEmail.toLowerCase()) {
      return NextResponse.json(
        { error: 'You cannot delete the currently signed-in Super Admin account.' },
        { status: 400 }
      );
    }

    const idx = staffStore.findIndex((u) => u.id === targetId);
    const removedInMemory = idx !== -1;
    if (removedInMemory) {
      staffStore.splice(idx, 1);
    }
    const deletedInDb = await tryDeleteStaffUserFromMySql(targetId);

    if (!removedInMemory && !deletedInDb) {
      return NextResponse.json({ error: 'Staff account not found.' }, { status: 404 });
    }

    recordAuditLog({
      actorEmail,
      actorRole: actorRole!,
      action: 'STAFF_USER_DELETED',
      entityType: 'STAFF',
      entityId: targetId,
      details: `Deleted staff account ${targetUser?.email ?? targetId}.`,
    });

    return NextResponse.json({ message: 'Staff user deleted.' }, { status: 200 });
  } catch (err) {
    console.error('[staff] DELETE failed:', err);
    return NextResponse.json({ error: 'Could not delete staff user.' }, { status: 400 });
  }
}