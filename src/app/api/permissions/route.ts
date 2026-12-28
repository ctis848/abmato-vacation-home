import type { RowDataPacket } from 'mysql2/promise';
import { NextRequest, NextResponse } from 'next/server';
import { createMySqlConnection, getMySqlPool } from '@/lib/db';
import { StaffRole } from '@/types/booking';
import {
  ALL_RBAC_PERMISSIONS,
  CONFIGURABLE_STAFF_ROLES,
  DEFAULT_ROLE_PERMISSIONS,
  getRolePermissionsMatrix,
  RbacPermission,
  setRolePermissionsForRole,
} from '@/lib/rbac';
import { recordAuditLog } from '@/app/api/audit-logs/route';
import {
  ADMIN_SESSION_COOKIE,
  verifyAdminSessionToken,
} from '@/lib/pms/adminAuth';
import { resolveTenantContext } from '@/lib/tenant-context';

async function loadMatrixFromMySql(tenantId: string): Promise<{
  roles: Record<StaffRole, RbacPermission[]>;
  loadedFromDatabase: boolean;
}> {
  const baseMatrix = getRolePermissionsMatrix();
  const merged: Record<StaffRole, RbacPermission[]> = {
    ...baseMatrix,
    SUPER_ADMIN: [...ALL_RBAC_PERMISSIONS],
  };

  const pool = getMySqlPool();
  const conn = pool ? null : await createMySqlConnection();
  if (!pool && !conn) {
    return { roles: merged, loadedFromDatabase: false };
  }

  try {
    const exec = pool ?? conn!;
    const [rows] = await exec.query<RowDataPacket[]>(
      'SELECT role_name, permission_key FROM role_permissions WHERE tenant_id = ?',
      [tenantId]
    );

    const grouped = new Map<
      Exclude<StaffRole, 'SUPER_ADMIN'>,
      Set<RbacPermission>
    >();
    for (const r of CONFIGURABLE_STAFF_ROLES) {
      grouped.set(r, new Set<RbacPermission>());
    }

    for (const row of rows) {
      const roleName = String(row.role_name) as Exclude<StaffRole, 'SUPER_ADMIN'>;
      const permKey = String(row.permission_key) as RbacPermission;
      if (
        CONFIGURABLE_STAFF_ROLES.includes(roleName) &&
        ALL_RBAC_PERMISSIONS.includes(permKey)
      ) {
        grouped.get(roleName)?.add(permKey);
      }
    }

    for (const roleName of CONFIGURABLE_STAFF_ROLES) {
      const dbPerms = Array.from(grouped.get(roleName) ?? []);
      const effectivePerms =
        dbPerms.length > 0 ? dbPerms : [...DEFAULT_ROLE_PERMISSIONS[roleName]];
      merged[roleName] = effectivePerms;
      setRolePermissionsForRole(roleName, effectivePerms);
    }

    return { roles: merged, loadedFromDatabase: true };
  } catch (err) {
    console.error('[permissions] loadMatrixFromMySql failed:', err);
    return { roles: merged, loadedFromDatabase: false };
  } finally {
    if (conn) {
      await conn.end();
    }
  }
}

async function persistRolePermissionsToMySql(
  tenantId: string,
  role: Exclude<StaffRole, 'SUPER_ADMIN'>,
  permissions: RbacPermission[]
): Promise<boolean> {
  const pool = getMySqlPool();
  const conn = pool ? await pool.getConnection() : await createMySqlConnection();
  if (!conn) return false;

  try {
    await conn.beginTransaction();

    await conn.execute(
      'DELETE FROM role_permissions WHERE tenant_id = ? AND role_name = ?',
      [tenantId, role]
    );

    if (permissions.length > 0) {
      const placeholders = permissions.map(() => '(?, ?, ?)').join(', ');
      const values: string[] = [];
      for (const perm of permissions) {
        values.push(tenantId, role, perm);
      }
      await conn.execute(
        `INSERT INTO role_permissions (tenant_id, role_name, permission_key) VALUES ${placeholders}`,
        values
      );
    }

    await conn.commit();
    return true;
  } catch (err) {
    try {
      await conn.rollback();
    } catch {
      // Ignore rollback errors
    }
    console.error('[permissions] persistRolePermissionsToMySql failed:', err);
    return false;
  } finally {
    if (pool) {
      (conn as Awaited<ReturnType<typeof pool.getConnection>>).release();
    } else {
      await conn.end();
    }
  }
}

export async function GET(request: NextRequest) {
  const ctx = await resolveTenantContext(request);
  const tenantId = ctx?.tenant.id ?? 'ten_abmato';

  const { roles, loadedFromDatabase } = await loadMatrixFromMySql(tenantId);

  return NextResponse.json(
    {
      tenantId,
      roles,
      loadedFromDatabase,
      configurableRoles: CONFIGURABLE_STAFF_ROLES,
      availablePermissions: ALL_RBAC_PERMISSIONS,
    },
    { status: 200 }
  );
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

    const body = (await request.json()) as {
      role?: StaffRole;
      permissions?: RbacPermission[];
    };

    const actorEmail = session.email;
    const actorRole = session.role as StaffRole;

    if (actorRole !== 'SUPER_ADMIN') {
      recordAuditLog({
        actorEmail,
        actorRole,
        action: 'RBAC_DENIED_PERMISSION_CONFIG',
        entityType: 'STAFF',
        entityId: body.role ?? 'ROLE_PERMISSIONS',
        details: `Blocked permission matrix update by role ${actorRole}. Only SUPER_ADMIN can configure user permission levels.`,
      });
      return NextResponse.json(
        {
          error:
            'Forbidden: Only SUPER_ADMIN can configure user permission levels.',
        },
        { status: 403 }
      );
    }

    const ctx = await resolveTenantContext(request);
    const tenantId = ctx?.tenant.id ?? 'ten_abmato';

    const targetRole = body.role;
    if (
      !targetRole ||
      !CONFIGURABLE_STAFF_ROLES.includes(
        targetRole as Exclude<StaffRole, 'SUPER_ADMIN'>
      )
    ) {
      return NextResponse.json(
        {
          error: `Select a configurable role (${CONFIGURABLE_STAFF_ROLES.join(', ')}).`,
        },
        { status: 400 }
      );
    }

    const nextPermissions = Array.from(
      new Set<RbacPermission>(
        Array.isArray(body.permissions)
          ? body.permissions.filter((p): p is RbacPermission =>
              ALL_RBAC_PERMISSIONS.includes(p)
            )
          : []
      )
    );

    const roleKey = targetRole as Exclude<StaffRole, 'SUPER_ADMIN'>;

    const persistedToDatabase = await persistRolePermissionsToMySql(
      tenantId,
      roleKey,
      nextPermissions
    );

    setRolePermissionsForRole(roleKey, nextPermissions);

    const { roles: updatedMatrix } = await loadMatrixFromMySql(tenantId);
    if (!persistedToDatabase) {
      updatedMatrix[roleKey] = nextPermissions;
    }

    recordAuditLog({
      actorEmail,
      actorRole: 'SUPER_ADMIN',
      action: 'ROLE_PERMISSIONS_UPDATED',
      entityType: 'STAFF',
      entityId: roleKey,
      details: `[tenant:${tenantId}] Updated ${roleKey} permissions to: ${
        nextPermissions.length > 0 ? nextPermissions.join(', ') : 'NONE'
      }.`,
    });

    return NextResponse.json(
      {
        message: `Updated permission level for ${roleKey}.`,
        tenantId,
        persistedToDatabase,
        roles: updatedMatrix,
      },
      { status: 200 }
    );
  } catch {
    return NextResponse.json(
      { error: 'Invalid permission update payload.' },
      { status: 400 }
    );
  }
}