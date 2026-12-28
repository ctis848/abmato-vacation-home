import type { RowDataPacket } from 'mysql2/promise';
import { NextRequest, NextResponse } from 'next/server';
import { createMySqlConnection, getMySqlPool } from '@/lib/db';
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
import type { InventoryItem, LocationName, StaffRole } from '@/types/booking';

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

const VALID_DEPARTMENTS: InventoryItem['department'][] = [
  'Kitchen',
  'Bar',
  'Housekeeping',
  'Maintenance',
];

const DEFAULT_SEED_INVENTORY: InventoryItem[] = [
  {
    id: 'INV-ABJ-001',
    sku: 'ABM-INV-RICE-25',
    name: 'Long-Grain Parboiled Rice (50kg Bag)',
    department: 'Kitchen',
    location: 'Abuja',
    quantity: 18,
    reorderLevel: 5,
    unitLabel: 'bags',
    updatedAt: '2026-12-12T00:00:00.000Z',
  },
  {
    id: 'INV-OGB-001',
    sku: 'ABM-INV-CHAP-12',
    name: 'Signature Chapman & Bar Mixers Case',
    department: 'Bar',
    location: 'Ogbomoso',
    quantity: 24,
    reorderLevel: 8,
    unitLabel: 'cases',
    updatedAt: '2026-12-12T00:00:00.000Z',
  },
  {
    id: 'INV-LOS-001',
    sku: 'ABM-INV-LIN-50',
    name: 'Luxury Cotton Bed Linen & Bath Sets',
    department: 'Housekeeping',
    location: 'Lagos',
    quantity: 40,
    reorderLevel: 12,
    unitLabel: 'sets',
    updatedAt: '2026-12-12T00:00:00.000Z',
  },
];

const inventoryStoreByTenant = new Map<string, InventoryItem[]>();

function getTenantInventoryStore(tenantId: string): InventoryItem[] {
  const existing = inventoryStoreByTenant.get(tenantId);
  if (existing) return existing;
  const seeded =
    tenantId === 'ten_abmato'
      ? DEFAULT_SEED_INVENTORY.map((item) => ({ ...item }))
      : [];
  inventoryStoreByTenant.set(tenantId, seeded);
  return seeded;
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

async function tryPersistInventoryToMySql(
  tenantId: string,
  item: InventoryItem
): Promise<boolean> {
  const res = await withDb(async (exec) => {
    try {
      await exec.execute(
        `INSERT INTO inventory_items (
          id, tenant_id, sku, name, department, location, quantity, reorder_level, unit_label
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          name = VALUES(name),
          department = VALUES(department),
          location = VALUES(location),
          quantity = VALUES(quantity),
          reorder_level = VALUES(reorder_level),
          unit_label = VALUES(unit_label)`,
        [
          item.id,
          tenantId,
          item.sku,
          item.name,
          item.department,
          item.location,
          item.quantity,
          item.reorderLevel,
          item.unitLabel,
        ]
      );
      return true;
    } catch {
      return false;
    }
  });
  return Boolean(res);
}

async function tryLoadInventoryFromMySql(
  tenantId: string,
  loc?: string
): Promise<InventoryItem[] | null> {
  return withDb(async (exec) => {
    try {
      const hasLoc = Boolean(loc && loc.trim());
      const sql = hasLoc
        ? `SELECT id, sku, name, department, location, quantity, reorder_level, unit_label, updated_at
           FROM inventory_items
           WHERE tenant_id = ? AND LOWER(location) = LOWER(?)
           ORDER BY updated_at DESC`
        : `SELECT id, sku, name, department, location, quantity, reorder_level, unit_label, updated_at
           FROM inventory_items
           WHERE tenant_id = ?
           ORDER BY updated_at DESC`;
      const params = hasLoc ? [tenantId, loc!.trim()] : [tenantId];
      const [rows] = await exec.query<RowDataPacket[]>(sql, params);
      if (!Array.isArray(rows) || rows.length === 0) return null;

      return rows.map((row) => ({
        id: String(row.id),
        sku: String(row.sku),
        name: String(row.name),
        department: String(
          row.department ?? 'Housekeeping'
        ) as InventoryItem['department'],
        location: String(row.location ?? 'Abuja') as LocationName,
        quantity: Number(row.quantity ?? 0),
        reorderLevel: Number(row.reorder_level ?? 0),
        unitLabel: String(row.unit_label ?? 'units'),
        updatedAt: toIsoString(row.updated_at),
      }));
    } catch {
      return null;
    }
  });
}

export async function GET(request: NextRequest) {
  const token = request.cookies.get(ADMIN_SESSION_COOKIE)?.value;
  const session = await verifyAdminSessionToken(token);
  if (!session) {
    return NextResponse.json(
      { error: 'Unauthorized: staff session required.' },
      { status: 401 }
    );
  }

  const sessionRole = session.role as StaffRole;
  if (!hasPermission(sessionRole, 'MANAGE_INVENTORY')) {
    return NextResponse.json(
      { error: 'Forbidden: insufficient privileges to view inventory.' },
      { status: 403 }
    );
  }

  const ctx = await resolveTenantContext(request);
  const tenantId = ctx?.tenant.id ?? 'ten_abmato';
  const loc = new URL(request.url).searchParams.get('location')?.trim() || '';

  const dbItems = await tryLoadInventoryFromMySql(tenantId, loc || undefined);
  if (dbItems) {
    return NextResponse.json(
      {
        tenantId,
        count: dbItems.length,
        items: dbItems,
        persistedToDatabase: true,
      },
      { status: 200 }
    );
  }

  const store = getTenantInventoryStore(tenantId);
  const items = loc
    ? store.filter((i) => i.location.toLowerCase() === loc.toLowerCase())
    : store;

  return NextResponse.json(
    {
      tenantId,
      count: items.length,
      items,
      persistedToDatabase: false,
    },
    { status: 200 }
  );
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

    const body = (await request.json()) as {
      sku?: string;
      name?: string;
      department?: InventoryItem['department'];
      location?: LocationName;
      quantity?: number;
      reorderLevel?: number;
      unitLabel?: string;
    };

    const actorEmail = session.email;
    const verifiedRole = session.role as StaffRole;

    if (!hasPermission(verifiedRole, 'MANAGE_INVENTORY')) {
      recordAuditLog({
        actorEmail,
        actorRole: verifiedRole,
        action: 'RBAC_DENIED_INVENTORY',
        entityType: 'INVENTORY',
        entityId: body.sku?.trim().toUpperCase() || 'INV-ITEM',
        details: `Blocked inventory modification by role ${verifiedRole}.`,
      });
      return NextResponse.json(
        {
          error:
            'Forbidden: Sign in with an authorized staff role to update inventory.',
        },
        { status: 403 }
      );
    }

    const ctx = await resolveTenantContext(request);
    const tenantId = ctx?.tenant.id ?? 'ten_abmato';

    const sku = body.sku?.trim().toUpperCase() ?? '';
    const name = body.name?.trim() ?? '';
    const quantity = Number(body.quantity ?? 0);
    const reorderLevel = Math.max(0, Number(body.reorderLevel ?? 5));
    const location = (body.location?.trim() || 'Abuja') as LocationName;
    const department = body.department;

    if (!sku || !name || !Number.isFinite(quantity) || quantity < 0) {
      return NextResponse.json(
        { error: 'SKU, item name, and non-negative quantity are required.' },
        { status: 400 }
      );
    }

    const branchValid = await isActiveTenantBranch(tenantId, location);
    if (!branchValid) {
      return NextResponse.json(
        {
          error: `Location "${location}" is not an active branch for ${tenantId}.`,
        },
        { status: 400 }
      );
    }

    const dept: InventoryItem['department'] =
      department && VALID_DEPARTMENTS.includes(department)
        ? department
        : 'Housekeeping';

    const store = getTenantInventoryStore(tenantId);
    const existingIdx = store.findIndex(
      (i) =>
        i.sku.toUpperCase() === sku &&
        i.location.toLowerCase() === location.toLowerCase()
    );

    if (existingIdx >= 0) {
      const updated: InventoryItem = {
        ...store[existingIdx],
        name,
        department: dept,
        quantity: Math.round(quantity),
        reorderLevel: Math.round(reorderLevel),
        unitLabel: body.unitLabel?.trim() || store[existingIdx].unitLabel,
        updatedAt: new Date().toISOString(),
      };
      const persistedToDatabase = await tryPersistInventoryToMySql(
        tenantId,
        updated
      );
      store[existingIdx] = updated;

      recordAuditLog({
        actorEmail,
        actorRole: verifiedRole,
        action: 'INVENTORY_UPDATED',
        entityType: 'INVENTORY',
        entityId: updated.sku,
        details: `[tenant:${tenantId}] Updated ${updated.name} (${updated.location}) stock to ${updated.quantity} ${updated.unitLabel}.`,
      });

      return NextResponse.json(
        {
          message: 'Inventory stock updated.',
          tenantId,
          persistedToDatabase,
          item: updated,
        },
        { status: 200 }
      );
    }

    const created: InventoryItem = {
      id: `INV-${tenantId}-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
      sku,
      name,
      department: dept,
      location,
      quantity: Math.round(quantity),
      reorderLevel: Math.round(reorderLevel),
      unitLabel: body.unitLabel?.trim() || 'units',
      updatedAt: new Date().toISOString(),
    };

    const persistedToDatabase = await tryPersistInventoryToMySql(
      tenantId,
      created
    );
    store.unshift(created);

    recordAuditLog({
      actorEmail,
      actorRole: verifiedRole,
      action: 'INVENTORY_ITEM_ADDED',
      entityType: 'INVENTORY',
      entityId: created.sku,
      details: `[tenant:${tenantId}] Added ${created.name} (${created.quantity} ${created.unitLabel}) in ${created.location}.`,
    });

    return NextResponse.json(
      {
        message: 'Inventory item added.',
        tenantId,
        persistedToDatabase,
        item: created,
      },
      { status: 201 }
    );
  } catch {
    return NextResponse.json(
      { error: 'Invalid inventory payload.' },
      { status: 400 }
    );
  }
}