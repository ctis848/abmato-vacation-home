import { NextRequest, NextResponse } from 'next/server';
import { InventoryItem, LocationName, StaffRole } from '@/types/booking';
import { createMySqlConnection } from '@/lib/db';
import { hasPermission } from '@/lib/rbac';
import { recordAuditLog } from '@/app/api/audit-logs/route';

const VALID_LOCATIONS: LocationName[] = ['Abuja', 'Lagos', 'Ogbomoso'];
const VALID_DEPARTMENTS: InventoryItem['department'][] = [
  'Kitchen',
  'Bar',
  'Housekeeping',
  'Maintenance',
];

const inventoryStore: InventoryItem[] = [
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

async function tryPersistInventoryToMySql(
  item: InventoryItem
): Promise<boolean> {
  try {
    const conn = await createMySqlConnection();
    if (!conn) return false;

    try {
      await conn.execute(
        `INSERT INTO inventory_items (
          id, sku, name, department, location, quantity, reorder_level, unit_label
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          name = VALUES(name),
          department = VALUES(department),
          quantity = VALUES(quantity),
          reorder_level = VALUES(reorder_level),
          unit_label = VALUES(unit_label)`,
        [
          item.id,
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
    } finally {
      await conn.end();
    }
  } catch {
    return false;
  }
}

async function tryLoadInventoryFromMySql(
  loc?: string
): Promise<InventoryItem[] | null> {
  try {
    const conn = await createMySqlConnection();
    if (!conn) return null;

    try {
      const hasLoc = loc && VALID_LOCATIONS.includes(loc as LocationName);
      const [rows] = hasLoc
        ? await conn.execute(
            `SELECT id, sku, name, department, location, quantity, reorder_level, unit_label, updated_at
             FROM inventory_items
             WHERE location = ?
             ORDER BY updated_at DESC`,
            [loc]
          )
        : await conn.execute(
            `SELECT id, sku, name, department, location, quantity, reorder_level, unit_label, updated_at
             FROM inventory_items
             ORDER BY updated_at DESC`
          );

      if (!Array.isArray(rows) || rows.length === 0) return null;

      return rows.map((rawRow) => {
        const row = rawRow as Record<string, unknown>;
        return {
          id: String(row.id),
          sku: String(row.sku),
          name: String(row.name),
          department: String(row.department) as InventoryItem['department'],
          location: String(row.location) as LocationName,
          quantity: Number(row.quantity),
          reorderLevel: Number(row.reorder_level),
          unitLabel: String(row.unit_label),
          updatedAt:
            row.updated_at instanceof Date
              ? row.updated_at.toISOString()
              : String(row.updated_at),
        };
      });
    } finally {
      await conn.end();
    }
  } catch {
    return null;
  }
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const loc = searchParams.get('location')?.trim();

  const dbItems = await tryLoadInventoryFromMySql(loc);
  const items =
    dbItems && dbItems.length > 0
      ? dbItems
      : loc && VALID_LOCATIONS.includes(loc as LocationName)
      ? inventoryStore.filter((i) => i.location === loc)
      : inventoryStore;

  return NextResponse.json(
    {
      count: items.length,
      items,
    },
    { status: 200 }
  );
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      sku?: string;
      name?: string;
      department?: InventoryItem['department'];
      location?: LocationName;
      quantity?: number;
      reorderLevel?: number;
      unitLabel?: string;
      actorEmail?: string;
      actorRole?: StaffRole;
    };

    const actorEmail = body.actorEmail?.trim() || 'anonymous@abmatos.com';
    const actorRole = body.actorRole;

    if (!hasPermission(actorRole, 'MANAGE_INVENTORY') || !actorRole) {
      recordAuditLog({
        actorEmail,
        actorRole: actorRole ?? 'SYSTEM',
        action: 'RBAC_DENIED_INVENTORY',
        entityType: 'INVENTORY',
        entityId: body.sku?.trim().toUpperCase() || 'INV-ITEM',
        details: `Blocked inventory modification by role ${actorRole ?? 'NONE'}.`,
      });
      return NextResponse.json(
        {
          error:
            'Forbidden: Sign in with an authorized staff role to update inventory.',
        },
        { status: 403 }
      );
    }

    const verifiedRole: StaffRole = actorRole;

    const sku = body.sku?.trim().toUpperCase() ?? '';
    const name = body.name?.trim() ?? '';
    const quantity = Number(body.quantity ?? 0);
    const reorderLevel = Math.max(0, Number(body.reorderLevel ?? 5));
    const location = body.location;
    const department = body.department;

    if (!sku || !name || !Number.isFinite(quantity) || quantity < 0) {
      return NextResponse.json(
        { error: 'SKU, item name, and non-negative quantity are required.' },
        { status: 400 }
      );
    }

    if (!location || !VALID_LOCATIONS.includes(location)) {
      return NextResponse.json(
        { error: 'Location must be Abuja, Lagos, or Ogbomoso.' },
        { status: 400 }
      );
    }

    const dept: InventoryItem['department'] =
      department && VALID_DEPARTMENTS.includes(department)
        ? department
        : 'Housekeeping';

    const existingIdx = inventoryStore.findIndex(
      (i) => i.sku.toUpperCase() === sku && i.location === location
    );

    if (existingIdx >= 0) {
      const updated: InventoryItem = {
        ...inventoryStore[existingIdx],
        name,
        department: dept,
        quantity: Math.round(quantity),
        reorderLevel: Math.round(reorderLevel),
        unitLabel:
          body.unitLabel?.trim() || inventoryStore[existingIdx].unitLabel,
        updatedAt: new Date().toISOString(),
      };
      const persistedToDatabase = await tryPersistInventoryToMySql(updated);
      inventoryStore[existingIdx] = updated;

      recordAuditLog({
        actorEmail,
        actorRole: verifiedRole,
        action: 'INVENTORY_UPDATED',
        entityType: 'INVENTORY',
        entityId: updated.sku,
        details: `Updated ${updated.name} (${updated.location}) stock to ${updated.quantity} ${updated.unitLabel}.`,
      });

      return NextResponse.json(
        {
          message: 'Inventory stock updated.',
          persistedToDatabase,
          item: updated,
        },
        { status: 200 }
      );
    }

    const created: InventoryItem = {
      id: `INV-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
      sku,
      name,
      department: dept,
      location,
      quantity: Math.round(quantity),
      reorderLevel: Math.round(reorderLevel),
      unitLabel: body.unitLabel?.trim() || 'units',
      updatedAt: new Date().toISOString(),
    };

    const persistedToDatabase = await tryPersistInventoryToMySql(created);
    inventoryStore.unshift(created);

    recordAuditLog({
      actorEmail,
      actorRole: verifiedRole,
      action: 'INVENTORY_ITEM_ADDED',
      entityType: 'INVENTORY',
      entityId: created.sku,
      details: `Added ${created.name} (${created.quantity} ${created.unitLabel}) in ${created.location}.`,
    });

    return NextResponse.json(
      {
        message: 'Inventory item added.',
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