import { NextRequest, NextResponse } from 'next/server';
import { StaffRole } from '@/types/booking';
import {
  ALL_RBAC_PERMISSIONS,
  CONFIGURABLE_STAFF_ROLES,
  getRolePermissionsMatrix,
  RbacPermission,
  setRolePermissionsForRole,
} from '@/lib/rbac';
import { recordAuditLog } from '@/app/api/audit-logs/route';

export async function GET() {
  return NextResponse.json(
    {
      roles: getRolePermissionsMatrix(),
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
        details: `Blocked permission matrix update by role ${actorRole ?? 'NONE'}. Only SUPER_ADMIN can configure user permission levels.`,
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
          error:
            'Select a configurable role (ADMIN, RECEPTIONIST, KITCHEN_BAR_STAFF, or HOUSEKEEPING).',
        },
        { status: 400 }
      );
    }

    const nextPermissions = Array.isArray(body.permissions)
      ? body.permissions.filter((p): p is RbacPermission =>
          ALL_RBAC_PERMISSIONS.includes(p)
        )
      : [];

    const updatedMatrix = setRolePermissionsForRole(
      targetRole as Exclude<StaffRole, 'SUPER_ADMIN'>,
      nextPermissions
    );

    recordAuditLog({
      actorEmail,
      actorRole: 'SUPER_ADMIN',
      action: 'ROLE_PERMISSIONS_UPDATED',
      entityType: 'STAFF',
      entityId: targetRole,
      details: `Updated ${targetRole} permissions to: ${
        nextPermissions.length > 0 ? nextPermissions.join(', ') : 'NONE'
      }.`,
    });

    return NextResponse.json(
      {
        message: `Updated permission level for ${targetRole}.`,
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