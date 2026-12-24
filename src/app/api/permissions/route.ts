import type { RowDataPacket } from 'mysql2/promise';
import { NextRequest, NextResponse } from 'next/server';
import { createMySqlConnection, getMySqlPool } from '@/lib/db';
import { StaffRole } from '@/types/booking';
import {
  ALL_RBAC_PERMISSIONS,
  CONFIGURABLE_STAFF_ROLES,
  getRolePermissionsMatrix,
  RbacPermission,
  setRolePermissionsForRole,
} from '@/lib/rbac';
import { recordAuditLog } from '@/app/api/audit-logs/route';

async function ensureRolePermissionsTable(
  exec: { execute: (sql: string) => Promise<unknown> }
) {
  await exec.execute(`
    CREATE TABLE IF NOT EXISTS role_permissions (
      role_name VARCHAR(40) NOT NULL,
      permission_key VARCHAR(64) NOT NULL,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (role_name, permission_key)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);
}

async function loadMatrixFromMySql(): Promise<{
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
    await ensureRolePermissionsTable(exec);
    const [rows] = await exec.query<RowDataPacket[]>(
      'SELECT role_name, permission_key FROM role_permissions'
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
      const perms = Array.from(grouped.get(roleName) ?? []);
      if (perms.length > 0) {
        merged[roleName] = perms;
        setRolePermissionsForRole(roleName, perms);
      }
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
  role: Exclude<StaffRole, 'SUPER_ADMIN'>,
  permissions: RbacPermission[]
): Promise<boolean> {
  const pool = getMySqlPool();
  if (pool) {
    const conn = await pool.getConnection();
    try {
      await ensureRolePermissionsTable(conn);
      await conn.beginTransaction();

      await conn.execute('DELETE FROM role_permissions WHERE role_name = ?', [
        role,
      ]);

      if (permissions.length > 0) {
        const placeholders = permissions.map(() => '(?, ?)').join(', ');
        const values: string[] = [];
        for (const perm of permissions) {
          values.push(role, perm);
        }
        await conn.execute(
          `INSERT INTO role_permissions (role_name, permission_key) VALUES ${placeholders}`,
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
      conn.release();
    }
  }

  const conn = await createMySqlConnection();
  if (!conn) return false;

  try {
    await ensureRolePermissionsTable(conn);
    await conn.beginTransaction();

    await conn.execute('DELETE FROM role_permissions WHERE role_name = ?', [
      role,
    ]);

    if (permissions.length > 0) {
      const placeholders = permissions.map(() => '(?, ?)').join(', ');
      const values: string[] = [];
      for (const perm of permissions) {
        values.push(role, perm);
      }
      await conn.execute(
        `INSERT INTO role_permissions (role_name, permission_key) VALUES ${placeholders}`,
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
    await conn.end();
  }
}

export async function GET() {
  const { roles, loadedFromDatabase } = await loadMatrixFromMySql();

  return NextResponse.json(
    {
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
    const body = (await request.json()) as {
      role?: StaffRole;
      permissions?: RbacPermission[];
      actorEmail?: string;
      actorRole?: StaffRole;
    };

    const actorEmail = body.actorEmail?.trim() || 'unknown@abmatos.com';
    const actorRole = body.actorRole;

    if (actorRole !== 'SUPER_ADMIN') {
      recordAuditLog({
        actorEmail,
        actorRole: actorRole ?? 'SYSTEM',
        action: 'RBAC_DENIED_PERMISSION_CONFIG',
        entityType: 'STAFF',
        entityId: body.role ?? 'ROLE_PERMISSIONS',
        details: `Blocked permission matrix update by role ${
          actorRole ?? 'NONE'
        }. Only SUPER_ADMIN can configure user permission levels.`,
      });
      return NextResponse.json(
        {
          error:
            'Forbidden: Only SUPER_ADMIN can configure user permission levels.',
        },
        { status: 403 }
      );
    }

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
      roleKey,
      nextPermissions
    );

    setRolePermissionsForRole(roleKey, nextPermissions);

    const { roles: updatedMatrix } = await loadMatrixFromMySql();
    if (!persistedToDatabase) {
      updatedMatrix[roleKey] = nextPermissions;
    }

    recordAuditLog({
      actorEmail,
      actorRole: 'SUPER_ADMIN',
      action: 'ROLE_PERMISSIONS_UPDATED',
      entityType: 'STAFF',
      entityId: roleKey,
      details: `Updated ${roleKey} permissions to: ${
        nextPermissions.length > 0 ? nextPermissions.join(', ') : 'NONE'
      }.`,
    });

    return NextResponse.json(
      {
        message: `Updated permission level for ${roleKey}.`,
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