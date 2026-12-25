import { NextRequest, NextResponse } from 'next/server';
import { createMySqlConnection } from '@/lib/db';
import { hasPermission } from '@/lib/rbac';
import { recordAuditLog } from '@/app/api/audit-logs/route';
import {
  LocationName,
  MenuChartItem,
  ServiceDepartment,
  StaffRole,
} from '@/types/booking';

const VALID_DEPARTMENTS: ServiceDepartment[] = [
  'Room Service',
  'Bar',
  'Kitchen',
];

let menuChartStore: MenuChartItem[] = [];

function canManageMenuChart(role?: StaffRole): boolean {
  if (!role) return false;
  return (
    role === 'SUPER_ADMIN' ||
    hasPermission(role, 'MANAGE_MENU_CHART') ||
    hasPermission(role, 'TAB_MENU_CHART') ||
    hasPermission(role, 'MANAGE_SERVICE_REQUESTS')
  );
}

async function ensureMenuTableExists(
  conn: Awaited<ReturnType<typeof createMySqlConnection>>
): Promise<void> {
  if (!conn) return;
  await conn.execute(`
    CREATE TABLE IF NOT EXISTS menu_chart_items (
      id VARCHAR(64) PRIMARY KEY,
      department VARCHAR(32) NOT NULL,
      name VARCHAR(160) NOT NULL,
      price_ngn INT NOT NULL DEFAULT 0,
      description TEXT,
      is_available TINYINT(1) NOT NULL DEFAULT 1,
      location VARCHAR(32) NOT NULL DEFAULT 'ALL',
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )
  `);
}

async function tryLoadMenuFromMySql(): Promise<MenuChartItem[] | null> {
  try {
    const conn = await createMySqlConnection();
    if (!conn) return null;
    try {
      await ensureMenuTableExists(conn);
      const [rows] = await conn.execute(
        `SELECT id, department, name, price_ngn, description, is_available, location, updated_at
         FROM menu_chart_items
         ORDER BY department ASC, name ASC`
      );
      if (!Array.isArray(rows)) return null;
      return rows.map((rawRow) => {
        const row = rawRow as Record<string, unknown>;
        return {
          id: String(row.id),
          department: String(row.department) as ServiceDepartment,
          name: String(row.name),
          priceNGN: Math.max(0, Number(row.price_ngn) || 0),
          description: row.description ? String(row.description) : '',
          isAvailable: Boolean(Number(row.is_available ?? 1)),
          location: (row.location ? String(row.location) : 'ALL') as
            | LocationName
            | 'ALL',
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

async function tryUpsertMenuItemInMySql(item: MenuChartItem): Promise<boolean> {
  try {
    const conn = await createMySqlConnection();
    if (!conn) return false;
    try {
      await ensureMenuTableExists(conn);
      await conn.execute(
        `INSERT INTO menu_chart_items (
          id, department, name, price_ngn, description, is_available, location
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          department = VALUES(department),
          name = VALUES(name),
          price_ngn = VALUES(price_ngn),
          description = VALUES(description),
          is_available = VALUES(is_available),
          location = VALUES(location)`,
        [
          item.id,
          item.department,
          item.name,
          item.priceNGN,
          item.description,
          item.isAvailable ? 1 : 0,
          item.location ?? 'ALL',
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

async function tryDeleteMenuItemInMySql(id: string): Promise<boolean> {
  try {
    const conn = await createMySqlConnection();
    if (!conn) return false;
    try {
      await ensureMenuTableExists(conn);
      await conn.execute(`DELETE FROM menu_chart_items WHERE id = ?`, [id]);
      return true;
    } finally {
      await conn.end();
    }
  } catch {
    return false;
  }
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const dept = searchParams.get('department')?.trim();
  const loc = searchParams.get('location')?.trim();
  const includeUnavailable = searchParams.get('includeUnavailable') === 'true';

  const dbItems = await tryLoadMenuFromMySql();
  const sourceList = dbItems !== null ? dbItems : menuChartStore;

  const filtered = sourceList.filter((item) => {
    if (!includeUnavailable && !item.isAvailable) return false;
    if (
      dept &&
      dept !== 'All' &&
      VALID_DEPARTMENTS.includes(dept as ServiceDepartment) &&
      item.department !== dept
    ) {
      return false;
    }
    if (
      loc &&
      loc !== 'All' &&
      item.location &&
      item.location !== 'ALL' &&
      item.location !== loc
    ) {
      return false;
    }
    return true;
  });

  return NextResponse.json(
    { count: filtered.length, items: filtered },
    { status: 200 }
  );
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      name?: string;
      priceNGN?: number;
      department?: ServiceDepartment;
      description?: string;
      isAvailable?: boolean;
      location?: LocationName | 'ALL';
      actorEmail?: string;
      actorRole?: StaffRole;
    };

    const actorEmail = body.actorEmail?.trim() || 'admin@abmatos.com';
    const actorRole = body.actorRole;

    if (!canManageMenuChart(actorRole)) {
      return NextResponse.json(
        { error: 'Forbidden: Menu Chart permission required.' },
        { status: 403 }
      );
    }

    const name = body.name?.trim() ?? '';
    const department = body.department;
    const priceNGN = Math.max(0, Math.round(Number(body.priceNGN ?? 0)));

    if (!name || !department || !VALID_DEPARTMENTS.includes(department)) {
      return NextResponse.json(
        { error: 'Menu name and valid department are required.' },
        { status: 400 }
      );
    }

    const created: MenuChartItem = {
      id: `menu-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
      department,
      name,
      priceNGN,
      description: body.description?.trim() ?? '',
      isAvailable: body.isAvailable !== false,
      location: body.location ?? 'ALL',
      updatedAt: new Date().toISOString(),
    };

    menuChartStore = [created, ...menuChartStore];
    const persistedToDatabase = await tryUpsertMenuItemInMySql(created);

    recordAuditLog({
      actorEmail,
      actorRole: actorRole ?? 'ADMIN',
      action: 'MENU_ITEM_CREATED',
      entityType: 'PROPERTY',
      entityId: created.id,
      details: `Created menu "${created.name}" (${created.department}) at NGN ${created.priceNGN}.`,
    });

    return NextResponse.json(
      { persistedToDatabase, item: created },
      { status: 201 }
    );
  } catch {
    return NextResponse.json(
      { error: 'Invalid menu item payload.' },
      { status: 400 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      id?: string;
      name?: string;
      priceNGN?: number;
      department?: ServiceDepartment;
      description?: string;
      isAvailable?: boolean;
      location?: LocationName | 'ALL';
      actorEmail?: string;
      actorRole?: StaffRole;
    };

    const actorEmail = body.actorEmail?.trim() || 'admin@abmatos.com';
    const actorRole = body.actorRole;

    if (!canManageMenuChart(actorRole)) {
      return NextResponse.json(
        { error: 'Forbidden: Menu Chart permission required.' },
        { status: 403 }
      );
    }

    const id = body.id?.trim() ?? '';
    if (!id) {
      return NextResponse.json(
        { error: 'Menu item id is required.' },
        { status: 400 }
      );
    }

    const dbItems = await tryLoadMenuFromMySql();
    const existing =
      (dbItems ?? menuChartStore).find((m) => m.id === id) ?? null;
    if (!existing) {
      return NextResponse.json(
        { error: 'Menu item not found.' },
        { status: 404 }
      );
    }

    const updated: MenuChartItem = {
      ...existing,
      name: body.name?.trim() || existing.name,
      priceNGN:
        typeof body.priceNGN === 'number' && Number.isFinite(body.priceNGN)
          ? Math.max(0, Math.round(body.priceNGN))
          : existing.priceNGN,
      department:
        body.department && VALID_DEPARTMENTS.includes(body.department)
          ? body.department
          : existing.department,
      description:
        typeof body.description === 'string'
          ? body.description.trim()
          : existing.description,
      isAvailable:
        typeof body.isAvailable === 'boolean'
          ? body.isAvailable
          : existing.isAvailable,
      location: body.location ?? existing.location ?? 'ALL',
      updatedAt: new Date().toISOString(),
    };

    menuChartStore = menuChartStore.map((m) => (m.id === id ? updated : m));
    const persistedToDatabase = await tryUpsertMenuItemInMySql(updated);

    recordAuditLog({
      actorEmail,
      actorRole: actorRole ?? 'ADMIN',
      action: 'MENU_ITEM_UPDATED',
      entityType: 'PROPERTY',
      entityId: updated.id,
      details: `Updated menu "${updated.name}" (${updated.department}) — Price: NGN ${updated.priceNGN}, Available: ${updated.isAvailable}.`,
    });

    return NextResponse.json(
      { persistedToDatabase, item: updated },
      { status: 200 }
    );
  } catch {
    return NextResponse.json(
      { error: 'Invalid menu update payload.' },
      { status: 400 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    let id = searchParams.get('id')?.trim() ?? '';
    let actorEmail = searchParams.get('actorEmail')?.trim() || 'admin@abmatos.com';
    let actorRole = searchParams.get('actorRole') as StaffRole | undefined;

    if (!id || !actorRole) {
      const body = (await request.json().catch(() => ({}))) as {
        id?: string;
        actorEmail?: string;
        actorRole?: StaffRole;
      };
      id = id || body.id?.trim() || '';
      actorEmail = body.actorEmail?.trim() || actorEmail;
      actorRole = actorRole || body.actorRole;
    }

    if (!canManageMenuChart(actorRole)) {
      return NextResponse.json(
        { error: 'Forbidden: Menu Chart permission required.' },
        { status: 403 }
      );
    }

    if (!id) {
      return NextResponse.json(
        { error: 'Menu item id is required.' },
        { status: 400 }
      );
    }

    const dbItems = await tryLoadMenuFromMySql();
    const target = (dbItems ?? menuChartStore).find((m) => m.id === id);
    menuChartStore = menuChartStore.filter((m) => m.id !== id);
    const persistedToDatabase = await tryDeleteMenuItemInMySql(id);

    recordAuditLog({
      actorEmail,
      actorRole: actorRole ?? 'ADMIN',
      action: 'MENU_ITEM_DELETED',
      entityType: 'PROPERTY',
      entityId: id,
      details: `Deleted menu item ${target ? `"${target.name}"` : id}.`,
    });

    return NextResponse.json(
      { deleted: true, id, persistedToDatabase },
      { status: 200 }
    );
  } catch {
    return NextResponse.json(
      { error: 'Invalid delete request.' },
      { status: 400 }
    );
  }
}