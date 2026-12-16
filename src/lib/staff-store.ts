import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { LocationName, StaffRole, StaffUser } from '@/types/booking';

export interface StoredStaffRecord extends StaffUser {
  passwordHash: string;
}

const DATA_DIR = path.join(process.cwd(), 'data');
const STAFF_FILE = path.join(DATA_DIR, 'staff-users.json');

export function hashStaffPassword(rawPassword: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(rawPassword.trim(), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyStaffPassword(rawPassword: string, storedHash: string): boolean {
  if (!rawPassword || !storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(rawPassword.trim(), salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

function getDefaultStaffRecords(): StoredStaffRecord[] {
  const defaultPassword = process.env.DEFAULT_SUPERADMIN_PASSWORD || 'AbmatoSuper2026!';
  return [
    {
      id: 'staff-super-admin-1',
      fullName: 'Abmato Super Admin',
      email: 'admin@abmatos.com',
      role: 'SUPER_ADMIN',
      location: 'ALL',
      isActive: true,
      passwordHash: hashStaffPassword(defaultPassword),
      createdAt: '2026-01-01T00:00:00.000Z',
    },
  ];
}

function ensureStaffFile(): StoredStaffRecord[] {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }

  if (!fs.existsSync(STAFF_FILE)) {
    const initial = getDefaultStaffRecords();
    fs.writeFileSync(STAFF_FILE, JSON.stringify(initial, null, 2), 'utf8');
    return initial;
  }

  try {
    const raw = fs.readFileSync(STAFF_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed as StoredStaffRecord[];
    }
  } catch {
    // Fall back to default seed if file was empty or malformed
  }

  const fallback = getDefaultStaffRecords();
  fs.writeFileSync(STAFF_FILE, JSON.stringify(fallback, null, 2), 'utf8');
  return fallback;
}

export function readAllStaffRecords(): StoredStaffRecord[] {
  return ensureStaffFile();
}

export function writeAllStaffRecords(records: StoredStaffRecord[]): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  fs.writeFileSync(STAFF_FILE, JSON.stringify(records, null, 2), 'utf8');
}

export function toPublicStaffUser(record: StoredStaffRecord): StaffUser {
  const { passwordHash: _ignored, ...publicUser } = record;
  void _ignored;
  return {
    ...publicUser,
    email: publicUser.email.trim().toLowerCase(),
    isActive: publicUser.isActive !== false,
  };
}

export function createStaffRecord(input: {
  fullName: string;
  email: string;
  password: string;
  role: StaffRole;
  location: LocationName | 'ALL';
}): { ok: true; user: StaffUser } | { ok: false; error: string } {
  const cleanEmail = input.email.trim().toLowerCase();
  const cleanName = input.fullName.trim();
  const cleanPassword = input.password.trim();

  if (!cleanName || !cleanEmail || cleanPassword.length < 6) {
    return {
      ok: false,
      error: 'Full name, valid email, and a password of at least 6 characters are required.',
    };
  }

  const records = readAllStaffRecords();
  const duplicate = records.some((r) => r.email.trim().toLowerCase() === cleanEmail);
  if (duplicate) {
    return { ok: false, error: `A staff account with email ${cleanEmail} already exists.` };
  }

  const newRecord: StoredStaffRecord = {
    id: `staff-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    fullName: cleanName,
    email: cleanEmail,
    role: input.role,
    location: input.location,
    isActive: true,
    passwordHash: hashStaffPassword(cleanPassword),
    createdAt: new Date().toISOString(),
  };

  records.push(newRecord);
  writeAllStaffRecords(records);

  return { ok: true, user: toPublicStaffUser(newRecord) };
}

export function updateStaffRecordById(
  id: string,
  updates: {
    fullName?: string;
    email?: string;
    role?: StaffRole;
    location?: LocationName | 'ALL';
    isActive?: boolean;
    password?: string;
  }
): { ok: true; user: StaffUser } | { ok: false; error: string } {
  const records = readAllStaffRecords();
  const index = records.findIndex((r) => r.id === id);
  if (index === -1) {
    return { ok: false, error: 'Staff account not found.' };
  }

  const current = records[index];
  const nextEmail = updates.email ? updates.email.trim().toLowerCase() : current.email.trim().toLowerCase();

  const emailConflict = records.some(
    (r, idx) => idx !== index && r.email.trim().toLowerCase() === nextEmail
  );
  if (emailConflict) {
    return { ok: false, error: `Email ${nextEmail} is already used by another staff user.` };
  }

  let nextPasswordHash = current.passwordHash;
  if (typeof updates.password === 'string' && updates.password.trim().length > 0) {
    if (updates.password.trim().length < 6) {
      return { ok: false, error: 'New password must be at least 6 characters.' };
    }
    nextPasswordHash = hashStaffPassword(updates.password.trim());
  }

  const updated: StoredStaffRecord = {
    ...current,
    fullName: updates.fullName ? updates.fullName.trim() : current.fullName,
    email: nextEmail,
    role: updates.role ?? current.role,
    location: updates.location ?? current.location,
    isActive: typeof updates.isActive === 'boolean' ? updates.isActive : current.isActive !== false,
    passwordHash: nextPasswordHash,
  };

  records[index] = updated;
  writeAllStaffRecords(records);

  return { ok: true, user: toPublicStaffUser(updated) };
}

export function authenticateStaffCredentials(
  email: string,
  password: string
): { ok: true; user: StaffUser } | { ok: false; error: string } {
  const cleanEmail = email.trim().toLowerCase();
  const cleanPassword = password.trim();
  const records = readAllStaffRecords();
  const match = records.find((r) => r.email.trim().toLowerCase() === cleanEmail);

  if (!match) {
    return { ok: false, error: 'Invalid email, password, or inactive account.' };
  }

  if (match.isActive === false) {
    return { ok: false, error: 'This staff account is deactivated.' };
  }

  const valid = verifyStaffPassword(cleanPassword, match.passwordHash);
  if (!valid) {
    return { ok: false, error: 'Invalid email, password, or inactive account.' };
  }

  return { ok: true, user: toPublicStaffUser(match) };
}