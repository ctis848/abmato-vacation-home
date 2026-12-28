import { StaffRole } from '@/types/booking';

export type ActionRbacPermission =
  | 'MANAGE_STAFF'
  | 'MANAGE_INVENTORY'
  | 'MANAGE_PROPERTIES'
  | 'MANAGE_FX_RATES'
  | 'MANAGE_SERVICE_REQUESTS'
  | 'MANAGE_MENU_CHART'
  | 'VIEW_AUDIT_LOGS'
  | 'EDIT_UNIT_PRICE'
  | 'EDIT_ROOM_PRICE'
  | 'EDIT_DISCOUNT';

export type TabRbacPermission =
  | 'TAB_ROOMS'
  | 'TAB_FX'
  | 'TAB_AUDIT'
  | 'TAB_INVENTORY'
  | 'TAB_BOOKINGS'
  | 'TAB_SERVICE'
  | 'TAB_MENU_CHART'
  | 'TAB_PURCHASE'
  | 'TAB_STAFF'
  | 'TAB_PERMISSIONS';

export type RbacPermission = ActionRbacPermission | TabRbacPermission;

export const ACTION_RBAC_PERMISSIONS: ActionRbacPermission[] = [
  'MANAGE_STAFF',
  'MANAGE_INVENTORY',
  'MANAGE_PROPERTIES',
  'MANAGE_FX_RATES',
  'MANAGE_SERVICE_REQUESTS',
  'MANAGE_MENU_CHART',
  'VIEW_AUDIT_LOGS',
  'EDIT_UNIT_PRICE',
  'EDIT_ROOM_PRICE',
  'EDIT_DISCOUNT',
];

export const TAB_RBAC_PERMISSIONS: TabRbacPermission[] = [
  'TAB_ROOMS',
  'TAB_FX',
  'TAB_AUDIT',
  'TAB_INVENTORY',
  'TAB_BOOKINGS',
  'TAB_SERVICE',
  'TAB_MENU_CHART',
  'TAB_PURCHASE',
  'TAB_STAFF',
  'TAB_PERMISSIONS',
];

export const ALL_RBAC_PERMISSIONS: RbacPermission[] = [
  ...ACTION_RBAC_PERMISSIONS,
  ...TAB_RBAC_PERMISSIONS,
];

export const CONFIGURABLE_STAFF_ROLES: Exclude<StaffRole, 'SUPER_ADMIN'>[] = [
  'CEO',
  'ADMIN',
  'MANAGER',
  'ACCOUNTANT',
  'AUDIT',
  'RECEPTIONIST',
  'KITCHEN_BAR_STAFF',
  'HOUSEKEEPING',
];

export const DEFAULT_ROLE_PERMISSIONS: Record<StaffRole, RbacPermission[]> = {
  SUPER_ADMIN: [...ALL_RBAC_PERMISSIONS],
  CEO: [...ALL_RBAC_PERMISSIONS],
  ADMIN: [...ALL_RBAC_PERMISSIONS],
  MANAGER: [
    'MANAGE_INVENTORY',
    'MANAGE_PROPERTIES',
    'MANAGE_SERVICE_REQUESTS',
    'MANAGE_MENU_CHART',
    'VIEW_AUDIT_LOGS',
    'TAB_ROOMS',
    'TAB_INVENTORY',
    'TAB_BOOKINGS',
    'TAB_SERVICE',
    'TAB_MENU_CHART',
    'TAB_PURCHASE',
    'TAB_AUDIT',
  ],
  ACCOUNTANT: [
    'MANAGE_FX_RATES',
    'VIEW_AUDIT_LOGS',
    'TAB_FX',
    'TAB_BOOKINGS',
    'TAB_PURCHASE',
    'TAB_AUDIT',
  ],
  AUDIT: ['VIEW_AUDIT_LOGS', 'TAB_AUDIT'],
  RECEPTIONIST: [
    'MANAGE_INVENTORY',
    'MANAGE_SERVICE_REQUESTS',
    'VIEW_AUDIT_LOGS',
    'TAB_BOOKINGS',
    'TAB_SERVICE',
    'TAB_INVENTORY',
  ],
  KITCHEN_BAR_STAFF: [
    'MANAGE_INVENTORY',
    'MANAGE_SERVICE_REQUESTS',
    'MANAGE_MENU_CHART',
    'TAB_SERVICE',
    'TAB_MENU_CHART',
    'TAB_INVENTORY',
  ],
  HOUSEKEEPING: [
    'MANAGE_INVENTORY',
    'MANAGE_SERVICE_REQUESTS',
    'TAB_SERVICE',
    'TAB_INVENTORY',
  ],
};

let runtimeRolePermissions: Record<StaffRole, RbacPermission[]> = {
  SUPER_ADMIN: [...DEFAULT_ROLE_PERMISSIONS.SUPER_ADMIN],
  CEO: [...DEFAULT_ROLE_PERMISSIONS.CEO],
  ADMIN: [...DEFAULT_ROLE_PERMISSIONS.ADMIN],
  MANAGER: [...DEFAULT_ROLE_PERMISSIONS.MANAGER],
  ACCOUNTANT: [...DEFAULT_ROLE_PERMISSIONS.ACCOUNTANT],
  AUDIT: [...DEFAULT_ROLE_PERMISSIONS.AUDIT],
  RECEPTIONIST: [...DEFAULT_ROLE_PERMISSIONS.RECEPTIONIST],
  KITCHEN_BAR_STAFF: [...DEFAULT_ROLE_PERMISSIONS.KITCHEN_BAR_STAFF],
  HOUSEKEEPING: [...DEFAULT_ROLE_PERMISSIONS.HOUSEKEEPING],
};

export function getRolePermissionsMatrix(): Record<StaffRole, RbacPermission[]> {
  return {
    SUPER_ADMIN: [...ALL_RBAC_PERMISSIONS],
    CEO: [...runtimeRolePermissions.CEO],
    ADMIN: [...runtimeRolePermissions.ADMIN],
    MANAGER: [...runtimeRolePermissions.MANAGER],
    ACCOUNTANT: [...runtimeRolePermissions.ACCOUNTANT],
    AUDIT: [...runtimeRolePermissions.AUDIT],
    RECEPTIONIST: [...runtimeRolePermissions.RECEPTIONIST],
    KITCHEN_BAR_STAFF: [...runtimeRolePermissions.KITCHEN_BAR_STAFF],
    HOUSEKEEPING: [...runtimeRolePermissions.HOUSEKEEPING],
  };
}

export function setRolePermissionsForRole(
  role: Exclude<StaffRole, 'SUPER_ADMIN'>,
  permissions: RbacPermission[]
): Record<StaffRole, RbacPermission[]> {
  const uniquePerms = Array.from(
    new Set<RbacPermission>(
      permissions.filter((p): p is RbacPermission =>
        ALL_RBAC_PERMISSIONS.includes(p)
      )
    )
  );
  runtimeRolePermissions = {
    ...runtimeRolePermissions,
    SUPER_ADMIN: [...ALL_RBAC_PERMISSIONS],
    [role]: uniquePerms,
  };
  return getRolePermissionsMatrix();
}

export function hasPermission(
  role: StaffRole | undefined | null,
  permission: RbacPermission
): boolean {
  if (!role) return false;
  if (role === 'SUPER_ADMIN') return true;
  return runtimeRolePermissions[role]?.includes(permission) ?? false;
}