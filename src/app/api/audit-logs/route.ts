import { NextRequest, NextResponse } from 'next/server';
import { AuditLogEntry, StaffRole } from '@/types/booking';
import { createMySqlConnection } from '@/lib/db';

const VALID_ENTITY_TYPES: AuditLogEntry['entityType'][] = [
  'STAFF',
  'INVENTORY',
  'BOOKING',
  'PROPERTY',
  'AUTH',
];

const auditLogsStore: AuditLogEntry[] = [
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
];

async function tryInsertAuditLogToMySql(entry: AuditLogEntry): Promise<void> {
  try {
    const conn = await createMySqlConnection();
    if (!conn) return;

    try {
      await conn.execute(
        `INSERT INTO audit_logs (
          id, actor_email, actor_role, action, entity_type, entity_id, details
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          entry.id,
          entry.actorEmail,
          entry.actorRole,
          entry.action,
          entry.entityType,
          entry.entityId,
          entry.details,
        ]
      );
    } finally {
      await conn.end();
    }
  } catch {
    // Fallback silently to in-memory store
  }
}

async function tryLoadAuditLogsFromMySql(
  entityType?: string
): Promise<AuditLogEntry[] | null> {
  try {
    const conn = await createMySqlConnection();
    if (!conn) return null;

    try {
      const hasEntity =
        entityType &&
        VALID_ENTITY_TYPES.includes(entityType as AuditLogEntry['entityType']);

      const [rows] = hasEntity
        ? await conn.execute(
            `SELECT id, actor_email, actor_role, action, entity_type, entity_id, details, created_at
             FROM audit_logs
             WHERE entity_type = ?
             ORDER BY created_at DESC`,
            [entityType]
          )
        : await conn.execute(
            `SELECT id, actor_email, actor_role, action, entity_type, entity_id, details, created_at
             FROM audit_logs
             ORDER BY created_at DESC`
          );

      if (!Array.isArray(rows) || rows.length === 0) return null;

      return rows.map((rawRow) => {
        const row = rawRow as Record<string, unknown>;
        return {
          id: String(row.id),
          actorEmail: String(row.actor_email),
          actorRole: String(row.actor_role) as StaffRole | 'SYSTEM',
          action: String(row.action),
          entityType: String(row.entity_type) as AuditLogEntry['entityType'],
          entityId: String(row.entity_id),
          details: String(row.details),
          createdAt:
            row.created_at instanceof Date
              ? row.created_at.toISOString()
              : String(row.created_at),
        };
      });
    } finally {
      await conn.end();
    }
  } catch {
    return null;
  }
}

export function recordAuditLog(params: {
  actorEmail: string;
  actorRole: StaffRole | 'SYSTEM';
  action: string;
  entityType: AuditLogEntry['entityType'];
  entityId: string;
  details: string;
}): AuditLogEntry {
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
  auditLogsStore.unshift(entry);
  void tryInsertAuditLogToMySql(entry);
  return entry;
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const entityType = searchParams.get('entityType')?.trim().toUpperCase();

  const dbLogs = await tryLoadAuditLogsFromMySql(entityType);
  const logs =
    dbLogs && dbLogs.length > 0
      ? dbLogs
      : entityType &&
        VALID_ENTITY_TYPES.includes(entityType as AuditLogEntry['entityType'])
      ? auditLogsStore.filter((l) => l.entityType === entityType)
      : auditLogsStore;

  return NextResponse.json(
    {
      count: logs.length,
      logs,
    },
    { status: 200 }
  );
}