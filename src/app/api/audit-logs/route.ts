import type { RowDataPacket } from 'mysql2/promise';
import { NextRequest, NextResponse } from 'next/server';
import { AuditLogEntry, StaffRole } from '@/types/booking';
import { createMySqlConnection, getMySqlPool } from '@/lib/db';
import {
  ADMIN_SESSION_COOKIE,
  verifyAdminSessionToken,
} from '@/lib/pms/adminAuth';
import { resolveTenantContext } from '@/lib/tenant-context';

type DbExecutor = {
  query: <R extends RowDataPacket[]>(
    sql: string,
    params?: ReadonlyArray<unknown>
  ) => Promise<[R, unknown]>;
  execute: (
    sql: string,
    params?: ReadonlyArray<unknown>
  ) => Promise<unknown>;
};

const DEFAULT_TENANT_ID = 'ten_abmato';

const VALID_ENTITY_TYPES: AuditLogEntry['entityType'][] = [
  'STAFF',
  'INVENTORY',
  'BOOKING',
  'PROPERTY',
  'AUTH',
];

const AUDIT_LOG_ROLES = new Set<string>(['SUPER_ADMIN', 'ADMIN', 'MANAGER']);

const auditLogsByTenant = new Map<string, AuditLogEntry[]>([
  [
    DEFAULT_TENANT_ID,
    [
      {
        id: 'AUD-INIT-001',
        actorEmail: 'superadmin@abmatos.com',
        actorRole: 'SUPER_ADMIN',
        action: 'SYSTEM_INITIALIZED',
        entityType: 'AUTH',
        entityId: 'ABMATO-CORE',
        details:
          'Initialized Super Admin account, multi-location catalog, and audit trail.',
        createdAt: '2026-12-12T00:00:00.000Z',
      },
    ],
  ],
]);

function getTenantAuditStore(tenantId: string): AuditLogEntry[] {
  const existing = auditLogsByTenant.get(tenantId);
  if (existing) return existing;
  const created: AuditLogEntry[] = [];
  auditLogsByTenant.set(tenantId, created);
  return created;
}

function toIsoString(val: unknown): string {
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'string' && val.trim()) return val;
  return new Date().toISOString();
}

async function withDb<T>(fn: (exec: DbExecutor) => Promise<T>): Promise<T | null> {
  const pool = getMySqlPool();
  if (pool) {
    return fn(pool as unknown as DbExecutor);
  }
  const conn = await createMySqlConnection();
  if (!conn) return null;
  try {
    return await fn(conn as unknown as DbExecutor);
  } finally {
    await conn.end();
  }
}

async function tryInsertAuditLogToMySql(
  tenantId: string,
  entry: AuditLogEntry
): Promise<void> {
  await withDb(async (exec) => {
    try {
      await exec.execute(
        `INSERT INTO audit_logs (
          id, tenant_id, actor_email, actor_role, action, entity_type, entity_id, details
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          entry.id,
          tenantId,
          entry.actorEmail,
          entry.actorRole,
          entry.action,
          entry.entityType,
          entry.entityId,
          entry.details,
        ]
      );
    } catch {
      // Fallback silently to in-memory store
    }
  });
}

async function tryLoadAuditLogsFromMySql(
  tenantId: string,
  entityType?: string
): Promise<AuditLogEntry[] | null> {
  return withDb(async (exec) => {
    try {
      const hasEntity =
        entityType &&
        VALID_ENTITY_TYPES.includes(entityType as AuditLogEntry['entityType']);

      const sql = hasEntity
        ? `SELECT id, actor_email, actor_role, action, entity_type, entity_id, details, created_at
           FROM audit_logs
           WHERE tenant_id = ? AND entity_type = ?
           ORDER BY created_at DESC
           LIMIT 250`
        : `SELECT id, actor_email, actor_role, action, entity_type, entity_id, details, created_at
           FROM audit_logs
           WHERE tenant_id = ?
           ORDER BY created_at DESC
           LIMIT 250`;

      const params = hasEntity ? [tenantId, entityType] : [tenantId];
      const [rows] = await exec.query<RowDataPacket[]>(sql, params);
      if (!Array.isArray(rows) || rows.length === 0) return null;

      return rows.map((row) => ({
        id: String(row.id),
        actorEmail: String(row.actor_email),
        actorRole: String(row.actor_role) as StaffRole | 'SYSTEM',
        action: String(row.action),
        entityType: String(row.entity_type) as AuditLogEntry['entityType'],
        entityId: String(row.entity_id),
        details: String(row.details),
        createdAt: toIsoString(row.created_at),
      }));
    } catch {
      return null;
    }
  });
}

export function recordAuditLog(params: {
  tenantId?: string;
  actorEmail: string;
  actorRole: StaffRole | 'SYSTEM';
  action: string;
  entityType: AuditLogEntry['entityType'];
  entityId: string;
  details: string;
}): AuditLogEntry {
  const tenantId = params.tenantId?.trim() || DEFAULT_TENANT_ID;
  const entry: AuditLogEntry = {
    id: `AUD-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
    actorEmail: params.actorEmail,
    actorRole: params.actorRole,
    action: params.action,
    entityType: params.entityType,
    entityId: params.entityId,
    details: params.details,
    createdAt: new Date().toISOString(),
  };

  const store = getTenantAuditStore(tenantId);
  store.unshift(entry);
  void tryInsertAuditLogToMySql(tenantId, entry);
  return entry;
}

export async function GET(request: NextRequest) {
  const token = request.cookies.get(ADMIN_SESSION_COOKIE)?.value;
  const session = await verifyAdminSessionToken(token);
  if (!session) {
    return NextResponse.json(
      { error: 'Unauthorized: valid staff session required.' },
      { status: 401 }
    );
  }

  if (!AUDIT_LOG_ROLES.has(String(session.role))) {
    return NextResponse.json(
      { error: 'Forbidden: insufficient privileges to view audit logs.' },
      { status: 403 }
    );
  }

  const ctx = await resolveTenantContext(request);
  const tenantId = ctx?.tenant.id ?? DEFAULT_TENANT_ID;

  const { searchParams } = new URL(request.url);
  const entityType = searchParams.get('entityType')?.trim().toUpperCase();

  const dbLogs = await tryLoadAuditLogsFromMySql(tenantId, entityType);
  const store = getTenantAuditStore(tenantId);
  const logs =
    dbLogs && dbLogs.length > 0
      ? dbLogs
      : entityType &&
        VALID_ENTITY_TYPES.includes(entityType as AuditLogEntry['entityType'])
      ? store.filter((l) => l.entityType === entityType)
      : store;

  return NextResponse.json(
    {
      tenantId,
      count: logs.length,
      logs,
      persistedToDatabase: Boolean(dbLogs && dbLogs.length > 0),
    },
    { status: 200 }
  );
}