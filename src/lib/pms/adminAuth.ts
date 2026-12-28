import crypto from 'crypto';
import type { NextRequest, NextResponse } from 'next/server';

export const ADMIN_SESSION_COOKIE = 'abmato_admin_session';
export const LEGACY_SESSION_COOKIES = [
  'abmato_staff_session',
  'staff_session',
] as const;

const SESSION_TTL_SECONDS = 60 * 60 * 12;

const ALLOWED_ROLES = new Set([
  'SUPER_ADMIN',
  'ADMIN',
  'CEO',
  'FINANCE',
  'MANAGER',
  'AUDIT',
  'RECEPTIONIST',
  'KITCHEN_BAR_STAFF',
  'HOUSEKEEPING',
]);

export interface AdminSessionPayload {
  email: string;
  role: string;
  tenantId: string;
  isPlatformOwner?: boolean;
  exp: number; // epoch seconds
}

function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function timingSafeEqualString(a: string, b: string): boolean {
  const enc = new TextEncoder();
  return timingSafeEqualBytes(enc.encode(a), enc.encode(b));
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function fromBase64Url(input: string): Uint8Array | null {
  try {
    const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized.padEnd(
      Math.ceil(normalized.length / 4) * 4,
      '='
    );
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function getSessionSecret(): string | null {
  const secret =
    process.env.ADMIN_SESSION_SECRET?.trim() ||
    process.env.STAFF_SESSION_SECRET?.trim() ||
    process.env.OUTBOX_WORKER_SECRET?.trim() ||
    process.env.CRON_SECRET?.trim();
  if (secret && secret.length >= 16) return secret;

  if (process.env.NODE_ENV !== 'production') {
    return crypto
      .createHash('sha256')
      .update('abmato-pms-local-dev-secret')
      .digest('hex');
  }

  return null;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  const enc = new TextEncoder();
  return globalThis.crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

export async function signAdminSessionToken(
  payload: Omit<AdminSessionPayload, 'exp'>,
  ttlSeconds = SESSION_TTL_SECONDS
): Promise<string | null> {
  const secret = getSessionSecret();
  if (!secret) return null;

  const fullPayload: AdminSessionPayload = {
    email: payload.email.trim().toLowerCase(),
    role: payload.role.trim().toUpperCase(),
    tenantId: payload.tenantId?.trim() || 'ten_abmato',
    isPlatformOwner: Boolean(payload.isPlatformOwner),
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };

  const encoded = toBase64Url(
    new TextEncoder().encode(JSON.stringify(fullPayload))
  );
  const key = await importHmacKey(secret);
  const sigBuffer = await globalThis.crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(encoded)
  );
  const sig = toBase64Url(new Uint8Array(sigBuffer));

  return `${encoded}.${sig}`;
}

export async function verifyAdminSessionToken(
  token: string | undefined
): Promise<AdminSessionPayload | null> {
  if (!token) return null;
  const secret = getSessionSecret();
  if (!secret) return null;

  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;

  const sigBytes = fromBase64Url(sig);
  if (!sigBytes) return null;

  const key = await importHmacKey(secret);
  const isValid = await globalThis.crypto.subtle.verify(
    'HMAC',
    key,
    sigBytes as unknown as BufferSource,
    new TextEncoder().encode(encoded)
  );
  if (!isValid) return null;

  try {
    const payloadBytes = fromBase64Url(encoded);
    if (!payloadBytes) return null;
    const parsed = JSON.parse(
      new TextDecoder().decode(payloadBytes)
    ) as AdminSessionPayload;

    if (
      typeof parsed.email !== 'string' ||
      typeof parsed.role !== 'string' ||
      typeof parsed.exp !== 'number'
    ) {
      return null;
    }

    if (parsed.exp <= Math.floor(Date.now() / 1000)) return null;
    const normalizedRole = parsed.role.trim().toUpperCase();
    if (!ALLOWED_ROLES.has(normalizedRole)) return null;

    return {
      email: parsed.email.trim().toLowerCase(),
      role: normalizedRole,
      tenantId: parsed.tenantId?.trim() || 'ten_abmato',
      isPlatformOwner: Boolean(parsed.isPlatformOwner),
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

export function isHttpsRequest(headers: Headers, protocol?: string): boolean {
  if (protocol === 'https:') return true;
  const forwardedProto = headers.get('x-forwarded-proto');
  if (forwardedProto) {
    return forwardedProto.split(',')[0]?.trim().toLowerCase() === 'https';
  }
  return false;
}

export function setAdminSessionCookie(
  response: NextResponse,
  token: string,
  options: { secure: boolean; maxAge?: number }
): void {
  response.cookies.set(ADMIN_SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: options.secure,
    path: '/',
    maxAge: options.maxAge ?? SESSION_TTL_SECONDS,
  });
}

export function clearAdminSessionCookies(
  response: NextResponse,
  options: { secure: boolean }
): void {
  const names = [ADMIN_SESSION_COOKIE, ...LEGACY_SESSION_COOKIES];
  for (const name of names) {
    response.cookies.set(name, '', {
      httpOnly: true,
      sameSite: 'lax',
      secure: options.secure,
      path: '/',
      maxAge: 0,
    });
  }
}

export function hasValidWorkerSecret(request: NextRequest): boolean {
  const expected =
    process.env.OUTBOX_WORKER_SECRET?.trim() || process.env.CRON_SECRET?.trim();
  if (!expected) return false;

  const headerSecret = request.headers.get('x-worker-secret')?.trim();
  const authHeader = request.headers.get('authorization')?.trim();
  const bearer = authHeader?.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const candidate = headerSecret || bearer;
  if (!candidate) return false;

  return timingSafeEqualString(expected, candidate);
}

export async function isAdminAuthorized(request: NextRequest): Promise<boolean> {
  if (hasValidWorkerSecret(request)) return true;
  const token = request.cookies.get(ADMIN_SESSION_COOKIE)?.value;
  return (await verifyAdminSessionToken(token)) !== null;
}