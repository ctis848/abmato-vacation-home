import crypto from 'crypto';
import type { RowDataPacket } from 'mysql2/promise';
import { NextRequest, NextResponse } from 'next/server';
import { LocationName, StaffRole, StaffUser } from '@/types/booking';
import { getMySqlPool } from '@/lib/db';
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

interface StoredStaffUser {
  id: string;
  tenantId: string;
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
  tenant_id: string | null;
  full_name: string;
  email: string;
  password_hash: string | null;
  role: string;
  location: string;
  is_active: number | boolean;
  created_at: Date | string;
}

interface MySqlErrorLike {
  code?: string;
  errno?: number;
  sqlMessage?: string;
  message?: string;
}

interface LoadStaffResult {
  users: StoredStaffUser[] | null;
  reason?: 'pool_unavailable' | 'query_error' | 'timeout';
  detail?: string;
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

const STAFF_CACHE_TTL_MS = 10_000;
const MYSQL_READ_BUDGET_MS = 10_000;

const cachedStaffByTenant = new Map<
  string,
  { users: StoredStaffUser[]; expiresAt: number }
>();
const inFlightStaffByTenant = new Map<string, Promise<LoadStaffResult>>();

function formatMySqlError(err: unknown): string {
  const e = err as MySqlErrorLike | undefined;
  const parts = [
    e?.code ? `[${e.code}]` : '',
    e?.sqlMessage || e?.message || 'Unknown MySQL error',
  ].filter(Boolean);
  return parts.join(' ');
}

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

  const candidateHex = legacySha256(clean);
  const candidate = Buffer.from(candidateHex, 'hex');
  const expected = Buffer.from(storedHash, 'hex');
  if (candidate.length !== expected.length) return false;
  return crypto.timingSafeEqual(candidate, expected);
}

function normalizeName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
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

const seedStaffUsers: StoredStaffUser[] = [
  {
    id: 'STF-SUPER-001',
    tenantId: DEFAULT_TENANT_ID,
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
    tenantId: DEFAULT_TENANT_ID,
    fullName: 'Front Desk Receptionist',
    email: 'reception@abmatos.com',
    role: 'RECEPTIONIST',
    location: 'ALL',
    isActive: true,
    createdAt: '2026-12-12T00:00:00.000Z',
    passwordHash: hashPassword('Reception@2026'),
  },
];

function invalidateStaffCache(tenantId?: string): void {
  if (tenantId) {
    cachedStaffByTenant.delete(tenantId);
  } else {
    cachedStaffByTenant.clear();
  }
}

async function persistStaffUserToMySql(
  user: StoredStaffUser
): Promise<{ ok: boolean; error?: string }> {
  const pool = getMySqlPool();
  if (!pool) {
    return {
      ok: false,
      error:
        'Database pool unavailable (check DATABASE_HOST, DATABASE_NAME, DATABASE_USER).',
    };
  }

  const params = [
    user.id,
    user.tenantId,
    user.fullName,
    user.email,
    user.passwordHash,
    user.role,
    user.location,
    user.isActive ? 1 : 0,
  ];
  const sql = `INSERT INTO staff_users (
      id, tenant_id, full_name, email, password_hash, role, location, is_active
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE
      full_name = VALUES(full_name),
      email = VALUES(email),
      password_hash = VALUES(password_hash),
      role = VALUES(role),
      location = VALUES(location),
      is_active = VALUES(is_active)`;

  try {
    await pool.execute(sql, params);
    invalidateStaffCache(user.tenantId);
    return { ok: true };
  } catch (err) {
    const formatted = formatMySqlError(err);
    console.error('[staff] persistStaffUserToMySql failed:', formatted, err);
    return { ok: false, error: formatted };
  }
}

async function deleteStaffUserFromMySql(
  tenantId: string,
  id: string
): Promise<number> {
  const pool = getMySqlPool();
  if (!pool) return -1;

  try {
    const [result] = await pool.execute(
      `DELETE FROM staff_users WHERE tenant_id = ? AND id = ?`,
      [tenantId, id]
    );
    invalidateStaffCache(tenantId);
    return (result as { affectedRows?: number })?.affectedRows ?? 0;
  } catch (err) {
    console.error(
      '[staff] deleteStaffUserFromMySql failed:',
      formatMySqlError(err),
      err
    );
    return -1;
  }
}

async function queryStaffUsersFromMySql(
  tenantId: string
): Promise<LoadStaffResult> {
  const pool = getMySqlPool();
  if (!pool) {
    return {
      users: null,
      reason: 'pool_unavailable',
      detail:
        'getMySqlPool() returned null (missing DATABASE_HOST, DATABASE_NAME, or DATABASE_USER).',
    };
  }

  try {
    const [rows] = await pool.query<StaffUserRow[]>(
      `SELECT id, tenant_id, full_name, email, password_hash, role, location, is_active, created_at
       FROM staff_users
       WHERE tenant_id = ?
       ORDER BY created_at DESC`,
      [tenantId]
    );
    if (!Array.isArray(rows)) {
      return {
        users: null,
        reason: 'query_error',
        detail: 'MySQL query returned non-array rows.',
      };
    }

    const mapped = rows.map((row) => ({
      id: String(row.id),
      tenantId: String(row.tenant_id ?? tenantId),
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

    return { users: mapped };
  } catch (err) {
    const detail = formatMySqlError(err);
    console.error('[staff] queryStaffUsersFromMySql failed:', detail, err);
    return {
      users: cachedStaffByTenant.get(tenantId)?.users ?? null,
      reason: 'query_error',
      detail,
    };
  }
}

async function loadStaffUsersWithDiagnostics(
  tenantId: string,
  forceRefresh = false,
  budgetMs = MYSQL_READ_BUDGET_MS
): Promise<LoadStaffResult> {
  const now = Date.now();
  const cached = cachedStaffByTenant.get(tenantId);
  if (!forceRefresh && cached && now < cached.expiresAt) {
    return { users: cached.users };
  }

  if (forceRefresh) {
    invalidateStaffCache(tenantId);
  }

  let inFlight = inFlightStaffByTenant.get(tenantId);
  if (!inFlight) {
    inFlight = queryStaffUsersFromMySql(tenantId)
      .then((result) => {
        if (result.users) {
          cachedStaffByTenant.set(tenantId, {
            users: result.users,
            expiresAt: Date.now() + STAFF_CACHE_TTL_MS,
          });
          return { users: result.users };
        }
        const fallback = cachedStaffByTenant.get(tenantId)?.users ?? null;
        return {
          users: fallback,
          reason: result.reason,
          detail: result.detail,
        };
      })
      .catch((err) => {
        const detail = formatMySqlError(err);
        console.error('[staff] loadStaffUsersFromMySql failed:', detail, err);
        return {
          users: cachedStaffByTenant.get(tenantId)?.users ?? null,
          reason: 'query_error' as const,
          detail,
        };
      })
      .finally(() => {
        inFlightStaffByTenant.delete(tenantId);
      });
    inFlightStaffByTenant.set(tenantId, inFlight);
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      inFlight,
      new Promise<LoadStaffResult>((resolve) => {
        timer = setTimeout(() => {
          const fallback = cachedStaffByTenant.get(tenantId)?.users ?? null;
          const detail = `MySQL read exceeded ${budgetMs}ms budget.`;
          console.error('[staff] loadStaffUsersFromMySql timeout:', detail);
          resolve({
            users: fallback,
            reason: 'timeout',
            detail,
          });
        }, budgetMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function loadStaffUsersFromMySql(
  tenantId: string,
  forceRefresh = false,
  budgetMs = MYSQL_READ_BUDGET_MS
): Promise<StoredStaffUser[] | null> {
  const result = await loadStaffUsersWithDiagnostics(
    tenantId,
    forceRefresh,
    budgetMs
  );
  return result.users;
}

export async function authenticateStaffCredentials(
  email: string,
  password: string,
  tenantId = DEFAULT_TENANT_ID
): Promise<StaffUser | null> {
  const cleanEmail = email.trim().toLowerCase();
  const dbUsers = await loadStaffUsersFromMySql(tenantId).catch(() => null);

  if (dbUsers && dbUsers.length > 0) {
    const dbMatch = dbUsers.find(
      (u) => u.email.toLowerCase() === cleanEmail && u.isActive
    );
    if (dbMatch && verifyPassword(password, dbMatch.passwordHash)) {
      return toPublicStaffUser(dbMatch);
    }
    return null;
  }

  const seedMatch = seedStaffUsers.find(
    (u) =>
      u.tenantId === tenantId &&
      u.email.toLowerCase() === cleanEmail &&
      u.isActive
  );
  if (!seedMatch || !verifyPassword(password, seedMatch.passwordHash)) {
    return null;
  }
  return toPublicStaffUser(seedMatch);
}

export async function GET(request: NextRequest) {
  try {
    const token = request.cookies.get(ADMIN_SESSION_COOKIE)?.value;
    const session = await verifyAdminSessionToken(token);
    if (!session) {
      return NextResponse.json(
        { error: 'Unauthorized: staff session required.' },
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

    const ctx = await resolveTenantContext(request).catch(() => null);
    const tenantId = ctx?.tenant?.id ?? DEFAULT_TENANT_ID;

    const dbUsers = await loadStaffUsersFromMySql(tenantId).catch(() => null);
    const tenantSeeds = seedStaffUsers.filter((u) => u.tenantId === tenantId);
    const sourceUsers =
      dbUsers && dbUsers.length > 0 ? dbUsers : tenantSeeds;
    const safeUsers: StaffUser[] = sourceUsers.map(toPublicStaffUser);

    return NextResponse.json(
      {
        tenantId,
        count: safeUsers.length,
        users: safeUsers,
        source: dbUsers && dbUsers.length > 0 ? 'mysql' : 'seed_fallback',
      },
      { status: 200 }
    );
  } catch (err) {
    console.error('[staff] GET unhandled error:', err);
    const fallbackUsers = seedStaffUsers
      .filter((u) => u.tenantId === DEFAULT_TENANT_ID)
      .map(toPublicStaffUser);
    return NextResponse.json(
      {
        tenantId: DEFAULT_TENANT_ID,
        count: fallbackUsers.length,
        users: fallbackUsers,
        source: 'seed_fallback',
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

    const actorEmail = session.email;
    const actorRole = session.role as StaffRole;

    const body = (await request.json()) as {
      fullName?: string;
      email?: string;
      password?: string;
      role?: StaffRole;
      location?: LocationName | 'ALL';
      isActive?: boolean;
    };

    const ctx = await resolveTenantContext(request).catch(() => null);
    const tenantId = ctx?.tenant?.id ?? DEFAULT_TENANT_ID;

    if (actorRole !== 'SUPER_ADMIN' && !hasPermission(actorRole, 'MANAGE_STAFF')) {
      recordAuditLog({
        tenantId,
        actorEmail,
        actorRole,
        action: 'RBAC_DENIED_CREATE_STAFF',
        entityType: 'STAFF',
        entityId: body.email?.trim() || 'NEW_STAFF',
        details: `[tenant:${tenantId}] Blocked staff creation attempt by role ${actorRole}.`,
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
    const location = (body.location ?? 'ALL') as LocationName | 'ALL';

    if (!fullName || !email || password.length < 8) {
      return NextResponse.json(
        { error: 'Full name, email, and a password (min 8 chars) are required.' },
        { status: 400 }
      );
    }

    if (!role || !VALID_ROLES.includes(role)) {
      return NextResponse.json(
        { error: 'Invalid staff role selected.' },
        { status: 400 }
      );
    }

    if (
      location !== 'ALL' &&
      !(await isActiveTenantBranch(tenantId, location))
    ) {
      return NextResponse.json(
        {
          error: `Location "${location}" is not an active branch for ${tenantId}.`,
        },
        { status: 400 }
      );
    }

    const loadResult = await loadStaffUsersWithDiagnostics(tenantId, true);
    if (!loadResult.users) {
      return NextResponse.json(
        {
          error: 'Database unavailable: cannot create persistent staff user.',
          reason: loadResult.reason ?? 'unknown',
          detail: loadResult.detail,
        },
        { status: 503 }
      );
    }

    const dbUsers = loadResult.users;

    const existingEmailMatch = dbUsers.find(
      (u) => u.email.toLowerCase() === email
    );
    if (existingEmailMatch) {
      return NextResponse.json(
        {
          code: 'DUPLICATE_ACCOUNT',
          conflictField: 'email',
          error:
            'A staff account with that email already exists in this tenant.',
          existingUser: toPublicStaffUser(existingEmailMatch),
        },
        { status: 409 }
      );
    }

    const normalizedFullName = normalizeName(fullName);
    const existingNameMatch = dbUsers.find(
      (u) => normalizeName(u.fullName) === normalizedFullName
    );
    if (existingNameMatch) {
      return NextResponse.json(
        {
          code: 'DUPLICATE_ACCOUNT',
          conflictField: 'fullName',
          error: `A staff account named "${existingNameMatch.fullName}" already exists in this tenant.`,
          existingUser: toPublicStaffUser(existingNameMatch),
        },
        { status: 409 }
      );
    }

    const newUser: StoredStaffUser = {
      id: `STF-${Date.now()}-${crypto.randomInt(100, 999)}`,
      tenantId,
      fullName,
      email,
      role,
      location,
      isActive: body.isActive !== false,
      createdAt: new Date().toISOString(),
      passwordHash: hashPassword(password),
    };

    const persisted = await persistStaffUserToMySql(newUser);
    if (!persisted.ok) {
      return NextResponse.json(
        {
          error: persisted.error
            ? `Failed to persist staff user to database: ${persisted.error}`
            : 'Failed to persist staff user to database.',
        },
        { status: 503 }
      );
    }

    recordAuditLog({
      tenantId,
      actorEmail,
      actorRole,
      action: 'STAFF_USER_CREATED',
      entityType: 'STAFF',
      entityId: newUser.id,
      details: `[tenant:${tenantId}] Created ${role} account for ${fullName} (${email}) assigned to ${location}.`,
    });

    return NextResponse.json(
      {
        message: 'Staff user created.',
        tenantId,
        persistedToDatabase: true,
        user: toPublicStaffUser(newUser),
      },
      { status: 201 }
    );
  } catch (err) {
    console.error('[staff] POST failed:', formatMySqlError(err), err);
    return NextResponse.json(
      { error: 'Invalid staff creation payload.' },
      { status: 400 }
    );
  }
}

export async function PATCH(request: NextRequest) {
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
    const ctx = await resolveTenantContext(request).catch(() => null);
    const tenantId = ctx?.tenant?.id ?? DEFAULT_TENANT_ID;

    const body = (await request.json()) as {
      id?: string;
      userId?: string;
      targetEmail?: string;
      action?: 'UPDATE_PROFILE' | 'CHANGE_PASSWORD' | 'SELF_CHANGE_PASSWORD';
      currentPassword?: string;
      newPassword?: string;
      fullName?: string;
      email?: string;
      password?: string;
      role?: StaffRole;
      location?: LocationName | 'ALL';
      isActive?: boolean;
    };

    if (body.action === 'SELF_CHANGE_PASSWORD') {
      const selfEmail = actorEmail.trim().toLowerCase();
      const currentPassword = body.currentPassword?.trim() ?? '';
      const nextPassword = (body.newPassword || body.password || '').trim();

      if (!selfEmail || !currentPassword || nextPassword.length < 8) {
        return NextResponse.json(
          {
            error:
              'Current password and a new password (min 8 chars) are required.',
          },
          { status: 400 }
        );
      }

      const loadResult = await loadStaffUsersWithDiagnostics(tenantId, true);
      if (!loadResult.users) {
        return NextResponse.json(
          {
            error: 'Database unavailable: cannot update password.',
            reason: loadResult.reason ?? 'unknown',
            detail: loadResult.detail,
          },
          { status: 503 }
        );
      }

      const dbUsers = loadResult.users;
      const index = dbUsers.findIndex(
        (u) => u.email.toLowerCase() === selfEmail && u.isActive
      );
      if (index === -1) {
        return NextResponse.json(
          { error: 'Active staff account not found.' },
          { status: 404 }
        );
      }

      const currentUser = dbUsers[index];
      if (!verifyPassword(currentPassword, currentUser.passwordHash)) {
        return NextResponse.json(
          { error: 'Current password is incorrect.' },
          { status: 401 }
        );
      }

      const updatedUser: StoredStaffUser = {
        ...currentUser,
        passwordHash: hashPassword(nextPassword),
      };

      const persisted = await persistStaffUserToMySql(updatedUser);
      if (!persisted.ok) {
        return NextResponse.json(
          {
            error: persisted.error
              ? `Failed to persist new password to database: ${persisted.error}`
              : 'Failed to persist new password to database.',
          },
          { status: 503 }
        );
      }

      recordAuditLog({
        tenantId,
        actorEmail: currentUser.email,
        actorRole: currentUser.role,
        action: 'STAFF_PASSWORD_UPDATED',
        entityType: 'STAFF',
        entityId: currentUser.id,
        details: `[tenant:${tenantId}] Staff user ${currentUser.email} changed their own password.`,
      });

      return NextResponse.json(
        { tenantId, message: 'Your password has been updated.' },
        { status: 200 }
      );
    }

    if (actorRole !== 'SUPER_ADMIN' && !hasPermission(actorRole, 'MANAGE_STAFF')) {
      return NextResponse.json(
        {
          error:
            'Forbidden: Only SUPER_ADMIN accounts can update staff users.',
        },
        { status: 403 }
      );
    }

    const targetId = (body.id || body.userId || '').trim();
    const targetEmail = body.targetEmail?.trim().toLowerCase() ?? '';
    if (!targetId && !targetEmail) {
      return NextResponse.json(
        { error: 'Staff ID or email is required.' },
        { status: 400 }
      );
    }

    const loadResult = await loadStaffUsersWithDiagnostics(tenantId, true);
    if (!loadResult.users) {
      return NextResponse.json(
        {
          error: 'Database unavailable: cannot update staff user.',
          reason: loadResult.reason ?? 'unknown',
          detail: loadResult.detail,
        },
        { status: 503 }
      );
    }

    const dbUsers = loadResult.users;
    const index = dbUsers.findIndex(
      (u) =>
        (targetId && u.id === targetId) ||
        (targetEmail && u.email.toLowerCase() === targetEmail)
    );
    if (index === -1) {
      return NextResponse.json(
        { error: 'Staff account not found.' },
        { status: 404 }
      );
    }

    const current = dbUsers[index];
    const nextEmail = body.email
      ? body.email.trim().toLowerCase()
      : current.email.trim().toLowerCase();

    const emailTakenUser = dbUsers.find(
      (u, idx) => idx !== index && u.email.toLowerCase() === nextEmail
    );
    if (emailTakenUser) {
      return NextResponse.json(
        {
          code: 'DUPLICATE_ACCOUNT',
          conflictField: 'email',
          error:
            'Another staff account already uses that email in this tenant.',
          existingUser: toPublicStaffUser(emailTakenUser),
        },
        { status: 409 }
      );
    }

    const nextRole =
      body.role && VALID_ROLES.includes(body.role) ? body.role : current.role;
    const nextLocation = (body.location ?? current.location) as
      | LocationName
      | 'ALL';
    if (
      nextLocation !== 'ALL' &&
      !(await isActiveTenantBranch(tenantId, nextLocation))
    ) {
      return NextResponse.json(
        {
          error: `Location "${nextLocation}" is not an active branch for ${tenantId}.`,
        },
        { status: 400 }
      );
    }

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
      isActive:
        typeof body.isActive === 'boolean' ? body.isActive : current.isActive,
      passwordHash: nextPasswordHash,
    };

    const persisted = await persistStaffUserToMySql(updatedUser);
    if (!persisted.ok) {
      return NextResponse.json(
        {
          error: persisted.error
            ? `Failed to persist staff update to database: ${persisted.error}`
            : 'Failed to persist staff update to database.',
        },
        { status: 503 }
      );
    }

    recordAuditLog({
      tenantId,
      actorEmail,
      actorRole,
      action: passwordChanged ? 'STAFF_PASSWORD_UPDATED' : 'STAFF_USER_UPDATED',
      entityType: 'STAFF',
      entityId: updatedUser.id,
      details: passwordChanged
        ? `[tenant:${tenantId}] Updated password for staff account ${updatedUser.email}.`
        : `[tenant:${tenantId}] Updated staff account ${updatedUser.email} (${updatedUser.role} • ${updatedUser.location}).`,
    });

    return NextResponse.json(
      {
        message: 'Staff user updated.',
        tenantId,
        persistedToDatabase: true,
        user: toPublicStaffUser(updatedUser),
      },
      { status: 200 }
    );
  } catch (err) {
    console.error('[staff] PATCH failed:', formatMySqlError(err), err);
    return NextResponse.json(
      { error: 'Invalid staff update payload.' },
      { status: 400 }
    );
  }
}

export async function DELETE(request: NextRequest) {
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
    const ctx = await resolveTenantContext(request).catch(() => null);
    const tenantId = ctx?.tenant?.id ?? DEFAULT_TENANT_ID;

    if (actorRole !== 'SUPER_ADMIN' && !hasPermission(actorRole, 'MANAGE_STAFF')) {
      return NextResponse.json(
        {
          error:
            'Forbidden: Only SUPER_ADMIN accounts can delete staff users.',
        },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(request.url);
    let targetId = searchParams.get('id')?.trim() ?? '';
    try {
      const body = (await request.json()) as { id?: string };
      if (!targetId && body.id) targetId = body.id.trim();
    } catch {
      // Allow query-only DELETE requests
    }

    if (!targetId) {
      return NextResponse.json(
        { error: 'Staff ID is required.' },
        { status: 400 }
      );
    }

    const loadResult = await loadStaffUsersWithDiagnostics(tenantId, true);
    if (!loadResult.users) {
      return NextResponse.json(
        {
          error: 'Database unavailable: cannot delete staff user.',
          reason: loadResult.reason ?? 'unknown',
          detail: loadResult.detail,
        },
        { status: 503 }
      );
    }

    const dbUsers = loadResult.users;
    const targetUser = dbUsers.find((u) => u.id === targetId);
    if (
      targetUser &&
      targetUser.email.toLowerCase() === actorEmail.toLowerCase()
    ) {
      return NextResponse.json(
        {
          error:
            'You cannot delete the currently signed-in Super Admin account.',
        },
        { status: 400 }
      );
    }

    const affectedRows = await deleteStaffUserFromMySql(tenantId, targetId);
    if (affectedRows < 0) {
      return NextResponse.json(
        { error: 'Failed to delete staff user from database.' },
        { status: 503 }
      );
    }
    if (affectedRows === 0) {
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
      details: `[tenant:${tenantId}] Deleted staff account ${targetUser?.email ?? targetId}.`,
    });

    return NextResponse.json(
      { tenantId, message: 'Staff user deleted.' },
      { status: 200 }
    );
  } catch (err) {
    console.error('[staff] DELETE failed:', formatMySqlError(err), err);
    return NextResponse.json(
      { error: 'Could not delete staff user.' },
      { status: 400 }
    );
  }
}