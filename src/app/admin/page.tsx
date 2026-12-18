'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import Navbar from '@/components/Navbar';
import {
  STAFF_SESSION_EVENT,
  STAFF_SESSION_STORAGE_KEY,
  useGlobalStaffMessenger,
} from '@/components/GlobalStaffMessengerProvider';
import { FloatingInternalMessage } from '@/components/InternalMessengerToast';
import { ABMATO_LOCATIONS, ABMATO_PROPERTIES } from '@/data/properties';
import { formatMoneyFromNGN } from '@/lib/pricing';
import {
  ALL_RBAC_PERMISSIONS,
  CONFIGURABLE_STAFF_ROLES,
  getRolePermissionsMatrix,
  hasPermission,
  RbacPermission,
} from '@/lib/rbac';
import {
  AuditLogEntry,
  BookingRecord,
  BookingStatus,
  CurrencyCode,
  HospitalityServiceRequest,
  InventoryItem,
  LocationName,
  MenuChartItem,
  PaymentGateway,
  PropertyCategory,
  PropertyUnit,
  ServiceDepartment,
  StaffRole,
  StaffUser,
} from '@/types/booking';

type AdminPageId =
  | 'rooms'
  | 'fx'
  | 'audit'
  | 'inventory'
  | 'bookings'
  | 'payment-log'
  | 'service'
  | 'menu-chart'
  | 'purchase'
  | 'staff'
  | 'messages'
  | 'permissions';

type PurchaseSubTabId =
  | 'supplier'
  | 'suppliers'
  | 'purchase-orders'
  | 'invoices'
  | 'payments'
  | 'returns'
  | 'credit-notes';

type ReservationLifecycleStatus = BookingStatus | 'CHECKED_IN';

type PaymentLogSource =
  | 'INITIAL_BOOKING'
  | 'WALK_IN'
  | 'VERIFY_CALLBACK'
  | 'WEBHOOK';

type PaymentLogStatus = 'SUCCESS' | 'FAILED' | 'PENDING';

interface PaymentLogEntry {
  id: string;
  paymentReference: string;
  bookingReference?: string | null;
  source: PaymentLogSource;
  gateway: 'Flutterwave';
  channel?: string | null;
  amountNGN: number;
  currency: string;
  status: PaymentLogStatus;
  guestName?: string | null;
  guestEmail?: string | null;
  location?: string | null;
  recordedAt: string;
}

type InventoryRowWithPrice = InventoryItem & {
  salesPriceNGN?: number;
};

interface StockItemCatalogEntry {
  id: string;
  sku: string;
  name: string;
  department: InventoryItem['department'];
  unitLabel: string;
  reorderLevel: number;
  defaultSalesPriceNGN: number;
}

interface SupplierRecord {
  id: string;
  code: string;
  name: string;
  contactPerson: string;
  email: string;
  phone: string;
  location: LocationName | 'ALL';
  category: string;
  paymentTerms: string;
  createdAt: string;
}

interface PurchaseOrderRecord {
  id: string;
  poNumber: string;
  supplierId: string;
  supplierName: string;
  location: LocationName;
  itemsSummary: string;
  totalAmountNGN: number;
  status: 'DRAFT' | 'ORDERED' | 'RECEIVED';
  createdAt: string;
}

interface PurchaseInvoiceLineItem {
  id: string;
  sku: string;
  name: string;
  department: InventoryItem['department'];
  location: LocationName;
  quantity: number;
  unitPriceNGN: number;
  unitLabel: string;
}

interface PurchaseInvoiceRecord {
  id: string;
  invoiceNumber: string;
  poNumber: string;
  supplierId: string;
  supplierName: string;
  location: LocationName;
  items: PurchaseInvoiceLineItem[];
  amountNGN: number;
  paidAmountNGN?: number;
  creditAppliedNGN?: number;
  dueDate: string;
  status: 'UNPAID' | 'PARTIAL' | 'PAID';
  stockAddedAtSave: boolean;
  expenseRecordedRef?: string;
  createdAt: string;
}

interface SupplierPaymentRecord {
  id: string;
  paymentRef: string;
  invoiceNumber: string;
  supplierId: string;
  supplierName: string;
  method: 'Bank Transfer' | 'Paystack' | 'Flutterwave' | 'Stripe' | 'Cash';
  amountNGN: number;
  paidAt: string;
}

interface PurchaseReturnRecord {
  id: string;
  returnNumber: string;
  poNumber: string;
  supplierId: string;
  supplierName: string;
  location: LocationName;
  itemsSummary: string;
  refundAmountNGN: number;
  reason: string;
  stockAdjusted?: boolean;
  createdAt: string;
}

interface SupplierCreditNoteRecord {
  id: string;
  creditNoteNumber: string;
  returnNumber: string;
  supplierId: string;
  supplierName: string;
  amountNGN: number;
  status: 'OPEN' | 'APPLIED';
  createdAt: string;
}

interface ScheduledRoomRateRule {
  id: string;
  unitId: string;
  unitCode: string;
  unitName: string;
  location: LocationName;
  startDate: string;
  endDate: string;
  scheduledRateNGN: number;
  label?: string;
}

interface PopupDragOffset {
  x: number;
  y: number;
}

const GATEWAY_FILTERS: Array<'All' | PaymentGateway> = [
  'All',
  'Flutterwave',
];

const LOCATION_FILTERS: Array<'All' | LocationName> = [
  'All',
  'Abuja',
  'Lagos',
  'Ogbomoso',
];

const BRANCH_LOCATIONS: LocationName[] = ['Abuja', 'Lagos', 'Ogbomoso'];

const BRANCH_PHONE_LINES: Partial<Record<LocationName, string>> = {
  Lagos: '09011883185',
  Ogbomoso: '07041961027, 08160027749',
};

const ADMIN_PAGE_DEFINITIONS: Array<{
  id: AdminPageId;
  title: string;
  subtitle: string;
  permission?: RbacPermission;
  superAdminOnly?: boolean;
}> = [
  {
    id: 'rooms',
    title: 'Location Rooms & Nightly Rates',
    subtitle: 'Manage property units, scheduled date rates, and nightly pricing across branches.',
    permission: 'TAB_ROOMS' as RbacPermission,
  },
  {
    id: 'fx',
    title: 'Multi-Currency FX Benchmarks',
    subtitle: 'Configure NGN exchange rates for USD, EUR, and GBP.',
    permission: 'TAB_FX' as RbacPermission,
  },
  {
    id: 'audit',
    title: 'Audit Log',
    subtitle: 'Track staff account updates, dispatches, and system actions.',
    permission: 'TAB_AUDIT' as RbacPermission,
  },
  {
    id: 'inventory',
    title: 'Inventory System',
    subtitle: 'Maintain item catalog, department stock levels, sales prices, and reorder alerts.',
    permission: 'TAB_INVENTORY' as RbacPermission,
  },
  {
    id: 'bookings',
    title: 'Reservations & Payment Ledger',
    subtitle: 'Review bookings, manage check-in/check-out status, and open guest folios.',
    permission: 'TAB_BOOKINGS' as RbacPermission,
  },
  {
    id: 'payment-log',
    title: 'Payment Log',
    subtitle: 'Verify initial advance bookings, walk-in guest payments, callback checks, and webhooks across devices.',
    permission: 'TAB_BOOKINGS' as RbacPermission,
  },
  {
    id: 'service',
    title: 'Room Service, Bar & Kitchen Queue',
    subtitle: 'Dispatch live guest orders and sync stock consumption on delivery.',
    permission: 'TAB_SERVICE' as RbacPermission,
  },
  {
    id: 'menu-chart',
    title: 'Menu Chart',
    subtitle: 'Create, edit menu items and prices, toggle availability, and remove items without code.',
    permission: 'TAB_MENU_CHART' as RbacPermission,
  },
  {
    id: 'purchase',
    title: 'Purchase Management',
    subtitle: 'Handle suppliers, purchase orders, supplier invoices, payments, returns, and credit notes.',
    permission: 'TAB_PURCHASE' as RbacPermission,
  },
  {
    id: 'staff',
    title: 'Create Staff Account',
    subtitle: 'Provision and manage staff users, roles, passwords, and branch assignments.',
    permission: 'TAB_STAFF' as RbacPermission,
  },
  {
    id: 'messages',
    title: 'Internal Messages',
    subtitle: 'Send direct or branch-wide operational messages to staff.',
    permission: 'SEND_INTERNAL_MESSAGES' as RbacPermission,
  },
  {
    id: 'permissions',
    title: 'User Permission Levels',
    subtitle: 'Super Admin role matrix for page visibility and action permissions.',
    permission: 'TAB_PERMISSIONS' as RbacPermission,
    superAdminOnly: true,
  },
];

const BOOKING_STATUS_FILTERS: Array<'All' | ReservationLifecycleStatus> = [
  'All',
  'CONFIRMED',
  'CHECKED_IN',
  'COMPLETED',
  'CANCELLED',
];

const PAYMENT_SOURCE_FILTERS: Array<'All' | PaymentLogSource> = [
  'All',
  'INITIAL_BOOKING',
  'WALK_IN',
  'VERIFY_CALLBACK',
  'WEBHOOK',
];

const PAYMENT_STATUS_FILTERS: Array<'All' | PaymentLogStatus> = [
  'All',
  'SUCCESS',
  'PENDING',
  'FAILED',
];

const DEPARTMENT_FILTERS: Array<'All' | ServiceDepartment> = [
  'All',
  'Room Service',
  'Bar',
  'Kitchen',
];

const AUDIT_ACTION_FILTERS: string[] = [
  'ALL',
  'STAFF_USER_CREATED',
  'STAFF_PASSWORD_UPDATED',
  'STAFF_USER_UPDATED',
  'SERVICE_DELIVERED',
];

const STAFF_ROLES: StaffRole[] = [
  'RECEPTIONIST',
  'ADMIN',
  'KITCHEN_BAR_STAFF',
  'HOUSEKEEPING',
  'SUPER_ADMIN',
];

const PERMISSION_MATRIX_STORAGE_KEY = 'abmato_role_permissions_matrix';
const SCHEDULED_RATES_STORAGE_KEY = 'abmato_scheduled_room_rates_v1';

function normalizeToken(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
}

function readStoredRoleMatrix(): Record<StaffRole, RbacPermission[]> {
  const base = getRolePermissionsMatrix();
  if (typeof window === 'undefined') return base;
  try {
    const raw = window.localStorage.getItem(PERMISSION_MATRIX_STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<
      Record<StaffRole, RbacPermission[]>
    >;
    return {
      ...base,
      ...parsed,
    };
  } catch {
    return base;
  }
}

function writeStoredRoleMatrix(matrix: Record<StaffRole, RbacPermission[]>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      PERMISSION_MATRIX_STORAGE_KEY,
      JSON.stringify(matrix)
    );
  } catch {
    // Ignore storage quota errors
  }
}

function readStoredRateSchedules(): ScheduledRoomRateRule[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(SCHEDULED_RATES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ScheduledRoomRateRule[]) : [];
  } catch {
    return [];
  }
}

function writeStoredRateSchedules(rules: ScheduledRoomRateRule[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      SCHEDULED_RATES_STORAGE_KEY,
      JSON.stringify(rules)
    );
  } catch {
    // Ignore storage errors
  }
}

export default function AdminBookingsPage() {
  const sequenceRef = useRef<number>(1);
  const nextSeq = () => {
    sequenceRef.current += 1;
    return sequenceRef.current;
  };

  const {
    setActiveStaffSession,
    clearStaffSession,
    refreshMessengerData,
    sendInternalMessage,
  } = useGlobalStaffMessenger();

  const [currency, setCurrency] = useState<CurrencyCode>('NGN');
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(true);
  const [bookings, setBookings] = useState<BookingRecord[]>([]);
  const [paymentLogs, setPaymentLogs] = useState<PaymentLogEntry[]>([]);
  const [paymentSourceFilter, setPaymentSourceFilter] = useState<
    'All' | PaymentLogSource
  >('All');
  const [paymentStatusFilter, setPaymentStatusFilter] = useState<
    'All' | PaymentLogStatus
  >('All');
  const [bookingStatusFilter, setBookingStatusFilter] = useState<
    'All' | ReservationLifecycleStatus
  >('All');
  const [bookingActionMsg, setBookingActionMsg] = useState<string | null>(null);
  const [billServiceToStay, setBillServiceToStay] = useState<boolean>(true);
  const [folioCopiedMsg, setFolioCopiedMsg] = useState<string | null>(null);

  // Draggable Guest Folio Popup State
  const [folioOffset, setFolioOffset] = useState<PopupDragOffset>({ x: 0, y: 0 });
  const [isFolioDragging, setIsFolioDragging] = useState<boolean>(false);
  const folioDragStartRef = useRef<{
    pointerX: number;
    pointerY: number;
    originX: number;
    originY: number;
  } | null>(null);

  const [serviceRequests, setServiceRequests] = useState<
    HospitalityServiceRequest[]
  >([]);
  const [serviceStatusMsg, setServiceStatusMsg] = useState<string | null>(null);
  const [departmentFilter, setDepartmentFilter] = useState<
    'All' | ServiceDepartment
  >('All');
  const [trafficMode, setTrafficMode] = useState<'NORMAL' | 'HIGH_VOLUME' | 'HOLD'>(
    'NORMAL'
  );

  // Menu Chart State
  const [menuChartItems, setMenuChartItems] = useState<MenuChartItem[]>([]);
  const [menuName, setMenuName] = useState<string>('');
  const [menuDepartment, setMenuDepartment] =
    useState<ServiceDepartment>('Kitchen');
  const [menuPriceNGN, setMenuPriceNGN] = useState<string>('10000');
  const [menuDescription, setMenuDescription] = useState<string>('');
  const [menuAvailable, setMenuAvailable] = useState<boolean>(true);
  const [editingMenuId, setEditingMenuId] = useState<string | null>(null);
  const [menuNotice, setMenuNotice] = useState<string | null>(null);

  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [searchTerm, setSearchTerm] = useState<string>('');
  const [gatewayFilter, setGatewayFilter] = useState<'All' | PaymentGateway>(
    'All'
  );
  const [locationFilter, setLocationFilter] = useState<'All' | LocationName>(
    'All'
  );
  const [selectedBooking, setSelectedBooking] = useState<BookingRecord | null>(
    null
  );

  // Staff Session & Account Privileges State
  const [sessionChecked, setSessionChecked] = useState<boolean>(false);
  const [activeStaff, setActiveStaff] = useState<StaffUser | null>(null);
  const [loginEmail, setLoginEmail] = useState<string>('');
  const [loginPassword, setLoginPassword] = useState<string>('');
  const [loginSubmitting, setLoginSubmitting] = useState<boolean>(false);
  const [loginMessage, setLoginMessage] = useState<string | null>(null);

  const [staffUsers, setStaffUsers] = useState<StaffUser[]>([]);
  const [newStaffName, setNewStaffName] = useState<string>('');
  const [newStaffEmail, setNewStaffEmail] = useState<string>('');
  const [newStaffPassword, setNewStaffPassword] = useState<string>('');
  const [newStaffRole, setNewStaffRole] = useState<StaffRole>('RECEPTIONIST');
  const [newStaffLocation, setNewStaffLocation] = useState<LocationName | 'ALL'>(
    'ALL'
  );
  const [staffMessage, setStaffMessage] = useState<string | null>(null);

  const [editingStaffId, setEditingStaffId] = useState<string | null>(null);
  const [editStaffName, setEditStaffName] = useState<string>('');
  const [editStaffEmail, setEditStaffEmail] = useState<string>('');
  const [editStaffRole, setEditStaffRole] = useState<StaffRole>('RECEPTIONIST');
  const [editStaffLocation, setEditStaffLocation] = useState<LocationName | 'ALL'>(
    'ALL'
  );
  const [passwordTargetId, setPasswordTargetId] = useState<string | null>(null);
  const [newPasswordInput, setNewPasswordInput] = useState<string>('');

  // Internal Messages State
  const [internalMessages, setInternalMessages] = useState<
    FloatingInternalMessage[]
  >([]);
  const [chatUserFilter, setChatUserFilter] = useState<string>('all');
  const [msgRecipient, setMsgRecipient] = useState<string>('ALL_STAFF');
  const [msgLocation, setMsgLocation] = useState<LocationName | 'ALL'>('ALL');
  const [msgSubject, setMsgSubject] = useState<string>('Operations Update');
  const [msgBody, setMsgBody] = useState<string>('');
  const [msgStatus, setMsgStatus] = useState<string | null>(null);

  // Super Admin Configurable Permission Matrix State
  const [roleMatrix, setRoleMatrix] = useState<
    Record<StaffRole, RbacPermission[]>
  >(() => readStoredRoleMatrix());
  const [selectedConfigRole, setSelectedConfigRole] =
    useState<Exclude<StaffRole, 'SUPER_ADMIN'>>('RECEPTIONIST');
  const [draftPermissions, setDraftPermissions] = useState<RbacPermission[]>(
    () => readStoredRoleMatrix().RECEPTIONIST ?? []
  );
  const [permissionMessage, setPermissionMessage] = useState<string | null>(
    null
  );

  // Stock Item Master (Item List) State
  const [stockItemList, setStockItemList] = useState<StockItemCatalogEntry[]>([]);
  const [masterSku, setMasterSku] = useState<string>('');
  const [masterName, setMasterName] = useState<string>('');
  const [masterDepartment, setMasterDepartment] =
    useState<InventoryItem['department']>('Kitchen');
  const [masterUnitLabel, setMasterUnitLabel] = useState<string>('units');
  const [masterReorderLevel, setMasterReorderLevel] = useState<string>('5');
  const [masterSalesPriceNGN, setMasterSalesPriceNGN] = useState<string>('0');
  const [selectedMasterItemId, setSelectedMasterItemId] = useState<string>('');
  const [selectedInvoiceCatalogItemId, setSelectedInvoiceCatalogItemId] =
    useState<string>('');

  // Inventory Stock State
  const [inventoryItems, setInventoryItems] = useState<InventoryRowWithPrice[]>(
    []
  );
  const [invSku, setInvSku] = useState<string>('');
  const [invName, setInvName] = useState<string>('');
  const [invDepartment, setInvDepartment] =
    useState<InventoryItem['department']>('Kitchen');
  const [invLocation, setInvLocation] = useState<LocationName>('Abuja');
  const [invQty, setInvQty] = useState<string>('0');
  const [invSalesPriceNGN, setInvSalesPriceNGN] = useState<string>('0');
  const [invUnitLabel, setInvUnitLabel] = useState<string>('units');
  const [invMessage, setInvMessage] = useState<string | null>(null);

  // Audit Log State & Quick Filter
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [auditActionFilter, setAuditActionFilter] = useState<string>('ALL');

  // Room & Location Rates State
  const [units, setUnits] = useState<PropertyUnit[]>(ABMATO_PROPERTIES);
  const [newLocation, setNewLocation] = useState<LocationName>('Abuja');
  const [newApartmentName, setNewApartmentName] =
    useState<string>('Abmato Abuja');
  const [newRoomName, setNewRoomName] = useState<string>('');
  const [newUnitCode, setNewUnitCode] = useState<string>('');
  const [newCategory, setNewCategory] =
    useState<PropertyCategory>('Hotel Suite');
  const [newNightlyRateNGN, setNewNightlyRateNGN] = useState<string>('50000');
  const [discountPercent, setDiscountPercent] = useState<string>('0');
  const [unitStatusMsg, setUnitStatusMsg] = useState<string | null>(null);

  // Scheduled Calendar Night Rate Rules State
  const [rateSchedules, setRateSchedules] = useState<ScheduledRoomRateRule[]>(
    () => readStoredRateSchedules()
  );
  const [calendarPreviewDate, setCalendarPreviewDate] =
    useState<string>('2026-12-16');
  const [scheduleUnitId, setScheduleUnitId] = useState<string>('');
  const [scheduleStartDate, setScheduleStartDate] =
    useState<string>('2026-12-16');
  const [scheduleEndDate, setScheduleEndDate] =
    useState<string>('2026-12-16');

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const today = new Date().toISOString().slice(0, 10);
      setCalendarPreviewDate(today);
      setScheduleStartDate(today);
      setScheduleEndDate(today);
    }, 0);

    return () => window.clearTimeout(timer);
  }, []);

  const [scheduleRateNGN, setScheduleRateNGN] = useState<string>('65000');
  const [scheduleLabel, setScheduleLabel] = useState<string>(
    'Scheduled Rate'
  );
  const [scheduleNotice, setScheduleNotice] = useState<string | null>(null);

  // Multi-Currency Exchange Rate State (NGN per 1 unit of foreign currency)
  const [ngnPerUsd, setNgnPerUsd] = useState<string>('1600');
  const [ngnPerEur, setNgnPerEur] = useState<string>('1730');
  const [ngnPerGbp, setNgnPerGbp] = useState<string>('2020');
  const [fxMessage, setFxMessage] = useState<string | null>(null);

  // Purchase Page & Sub-Tab State
  const [purchaseSubTab, setPurchaseSubTab] =
    useState<PurchaseSubTabId>('supplier');
  const [suppliers, setSuppliers] = useState<SupplierRecord[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrderRecord[]>(
    []
  );
  const [purchaseInvoices, setPurchaseInvoices] = useState<
    PurchaseInvoiceRecord[]
  >([]);
  const [supplierPayments, setSupplierPayments] = useState<
    SupplierPaymentRecord[]
  >([]);
  const [purchaseReturns, setPurchaseReturns] = useState<
    PurchaseReturnRecord[]
  >([]);
  const [creditNotes, setCreditNotes] = useState<SupplierCreditNoteRecord[]>(
    []
  );
  const [purchaseNotice, setPurchaseNotice] = useState<string | null>(null);

  // Sub-tab 1: New Supplier Form
  const [supCode, setSupCode] = useState<string>('');
  const [supName, setSupName] = useState<string>('');
  const [supContact, setSupContact] = useState<string>('');
  const [supEmail, setSupEmail] = useState<string>('');
  const [supPhone, setSupPhone] = useState<string>('');
  const [supLocation, setSupLocation] = useState<LocationName | 'ALL'>('Abuja');
  const [supCategory, setSupCategory] = useState<string>('');
  const [supTerms, setSupTerms] = useState<string>('');

  // Sub-tab 3: New Purchase Order Form
  const [poSupplierId, setPoSupplierId] = useState<string>('');
  const [poLocation, setPoLocation] = useState<LocationName>('Abuja');
  const [poItemsSummary, setPoItemsSummary] = useState<string>('');
  const [poAmountNGN, setPoAmountNGN] = useState<string>('0');

  // Sub-tab 4: Multi-Item Supplier Invoice Builder Form
  const [invNumber, setInvNumber] = useState<string>('');
  const [invPoNumber, setInvPoNumber] = useState<string>('');
  const [invSupplierId, setInvSupplierId] = useState<string>('');
  const [pinvLocation, setPinvLocation] = useState<LocationName>('Abuja');
  const [invDueDate, setInvDueDate] = useState<string>('2026-12-28');

  // Draft Line Item Inputs for Current Invoice
  const [lineSku, setLineSku] = useState<string>('');
  const [lineName, setLineName] = useState<string>('');
  const [lineDepartment, setLineDepartment] =
    useState<InventoryItem['department']>('Kitchen');
  const [lineQty, setLineQty] = useState<string>('1');
  const [lineUnitPriceNGN, setLineUnitPriceNGN] = useState<string>('0');
  const [lineUnitLabel, setLineUnitLabel] = useState<string>('units');
  const [draftInvoiceItems, setDraftInvoiceItems] = useState<
    PurchaseInvoiceLineItem[]
  >([]);

  // Sub-tab 5: Record Supplier Payment (Expense) Form
  const [payInvoiceNumber, setPayInvoiceNumber] = useState<string>('');
  const [paySupplierId, setPaySupplierId] = useState<string>('');
  const [payMethod, setPayMethod] =
    useState<SupplierPaymentRecord['method']>('Bank Transfer');
  const [payAmountNGN, setPayAmountNGN] = useState<string>('0');

  // Sub-tab 6: New Purchase Return Form
  const [retPoNumber, setRetPoNumber] = useState<string>('');
  const [retSupplierId, setRetSupplierId] = useState<string>('');
  const [retLocation, setRetLocation] = useState<LocationName>('Abuja');
  const [retItemsSummary, setRetItemsSummary] = useState<string>('');
  const [retRefundNGN, setRetRefundNGN] = useState<string>('0');
  const [retReason, setRetReason] = useState<string>('');
  const [retAdjustStock, setRetAdjustStock] = useState<boolean>(true);

  // Sub-tab 7: New Credit Note Form
  const [cnReturnNumber, setCnReturnNumber] = useState<string>('');
  const [cnSupplierId, setCnSupplierId] = useState<string>('');
  const [cnAmountNGN, setCnAmountNGN] = useState<string>('0');

  // Active Admin Page State
  const [activePage, setActivePage] = useState<AdminPageId>('rooms');

  const hasNamedPermission = useCallback(
    (permissionName: string): boolean => {
      if (!activeStaff) return false;
      if (activeStaff.role === 'SUPER_ADMIN') return true;
      const grantedForRole = (roleMatrix[activeStaff.role] ?? []) as string[];
      if (grantedForRole.length > 0) {
        return grantedForRole.includes(permissionName);
      }
      return (ALL_RBAC_PERMISSIONS as readonly string[]).includes(
        permissionName
      )
        ? hasPermission(activeStaff.role, permissionName as RbacPermission)
        : false;
    },
    [activeStaff, roleMatrix]
  );

  const canManageStaff = hasNamedPermission('MANAGE_STAFF');
  const canEditRoomOrUnitPrice =
    hasNamedPermission('EDIT_ROOM_PRICE') ||
    hasNamedPermission('EDIT_UNIT_PRICE');
  const canEditDiscount = hasNamedPermission('EDIT_DISCOUNT');
  const canManageInventory = hasNamedPermission('MANAGE_INVENTORY');
  const canManageMenuChart =
    activeStaff?.role === 'SUPER_ADMIN' ||
    hasNamedPermission('MANAGE_MENU_CHART') ||
    hasNamedPermission('TAB_MENU_CHART');

  const isPagePermitted = useCallback(
    (pageId: AdminPageId): boolean => {
      if (!activeStaff) return false;
      if (activeStaff.role === 'SUPER_ADMIN') return true;
      const pageMeta = ADMIN_PAGE_DEFINITIONS.find((p) => p.id === pageId);
      if (!pageMeta || pageMeta.superAdminOnly) return false;
      const grantedForRole = (roleMatrix[activeStaff.role] ?? []) as string[];
      if (pageMeta.permission && grantedForRole.includes(pageMeta.permission)) {
        return true;
      }
      switch (pageId) {
        case 'rooms':
          return grantedForRole.includes('MANAGE_PROPERTIES');
        case 'fx':
          return grantedForRole.includes('MANAGE_FX_RATES');
        case 'audit':
          return grantedForRole.includes('VIEW_AUDIT_LOGS');
        case 'inventory':
          return grantedForRole.includes('MANAGE_INVENTORY');
        case 'bookings':
        case 'payment-log':
          return grantedForRole.includes('VIEW_BOOKINGS');
        case 'service':
          return grantedForRole.includes('MANAGE_SERVICE_REQUESTS');
        case 'menu-chart':
          return (
            grantedForRole.includes('TAB_MENU_CHART') ||
            grantedForRole.includes('MANAGE_MENU_CHART')
          );
        case 'purchase':
          return grantedForRole.includes('MANAGE_PURCHASE');
        case 'staff':
          return grantedForRole.includes('MANAGE_STAFF');
        case 'messages':
          return grantedForRole.includes('SEND_INTERNAL_MESSAGES');
        default:
          return false;
      }
    },
    [activeStaff, roleMatrix]
  );

  // Strict Branch / Location Access Control
  const hasAllLocationAccess = useMemo(() => {
    if (!activeStaff) return false;
    return (
      activeStaff.role === 'SUPER_ADMIN' || activeStaff.location === 'ALL'
    );
  }, [activeStaff]);

  const assignedBranch: LocationName | null = useMemo(() => {
    if (!activeStaff || hasAllLocationAccess) return null;
    if (
      activeStaff.location === 'Abuja' ||
      activeStaff.location === 'Lagos' ||
      activeStaff.location === 'Ogbomoso'
    ) {
      return activeStaff.location;
    }
    return 'Abuja';
  }, [activeStaff, hasAllLocationAccess]);

  const effectiveLocationFilter: 'All' | LocationName = useMemo(() => {
    if (!hasAllLocationAccess && assignedBranch) {
      return assignedBranch;
    }
    return locationFilter;
  }, [hasAllLocationAccess, assignedBranch, locationFilter]);

  const allowedBranchLocations: LocationName[] = useMemo(() => {
    if (!hasAllLocationAccess && assignedBranch) {
      return [assignedBranch];
    }
    return BRANCH_LOCATIONS;
  }, [hasAllLocationAccess, assignedBranch]);

  useEffect(() => {
    if (!activeStaff) return;
    if (!hasAllLocationAccess && assignedBranch) {
      const timer = window.setTimeout(() => {
        setLocationFilter(assignedBranch);
        setNewLocation(assignedBranch);
        setNewApartmentName(`Abmato ${assignedBranch}`);
        setInvLocation(assignedBranch);
        setPoLocation(assignedBranch);
        setPinvLocation(assignedBranch);
        setRetLocation(assignedBranch);
        setSupLocation(assignedBranch);
        setMsgLocation(assignedBranch);
      }, 0);
      return () => window.clearTimeout(timer);
    }
  }, [activeStaff, hasAllLocationAccess, assignedBranch]);

  const persistPurchaseMutation = useCallback(
    async (
      entity:
        | 'item-list'
        | 'supplier'
        | 'purchase-order'
        | 'invoice'
        | 'payment'
        | 'return'
        | 'credit-note',
      record: unknown,
      method: 'POST' | 'PATCH' = 'POST'
    ) => {
      try {
        await fetch('/api/purchase', {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            entity,
            record,
            actorEmail: activeStaff?.email,
            actorRole: activeStaff?.role,
          }),
        });
      } catch {
        // Optimistic local state already applied
      }
    },
    [activeStaff]
  );

  const loadPurchaseData = useCallback(async () => {
    try {
      const res = await fetch('/api/purchase', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.itemList)) {
        setStockItemList(data.itemList as StockItemCatalogEntry[]);
      }
      if (Array.isArray(data.suppliers)) {
        setSuppliers(data.suppliers as SupplierRecord[]);
      }
      if (Array.isArray(data.purchaseOrders)) {
        setPurchaseOrders(data.purchaseOrders as PurchaseOrderRecord[]);
      }
      if (Array.isArray(data.invoices)) {
        setPurchaseInvoices(data.invoices as PurchaseInvoiceRecord[]);
      }
      if (Array.isArray(data.payments)) {
        setSupplierPayments(data.payments as SupplierPaymentRecord[]);
      }
      if (Array.isArray(data.returns)) {
        setPurchaseReturns(data.returns as PurchaseReturnRecord[]);
      }
      if (Array.isArray(data.creditNotes)) {
        setCreditNotes(data.creditNotes as SupplierCreditNoteRecord[]);
      }
    } catch {
      // Keep local state if endpoint is unavailable
    }
  }, []);

  useEffect(() => {
    const applySession = () => {
      try {
        const saved = window.sessionStorage.getItem(STAFF_SESSION_STORAGE_KEY);
        if (saved) {
          const parsed = JSON.parse(saved) as StaffUser;
          if (parsed?.email && parsed?.role && parsed?.isActive !== false) {
            setActiveStaff(parsed);
            setSessionChecked(true);
            return;
          }
        }
        setActiveStaff(null);
        setSelectedBooking(null);
      } catch {
        setActiveStaff(null);
      } finally {
        setSessionChecked(true);
      }
    };

    const timer = window.setTimeout(applySession, 0);
    window.addEventListener(STAFF_SESSION_EVENT, applySession);
    window.addEventListener('storage', applySession);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener(STAFF_SESSION_EVENT, applySession);
      window.removeEventListener('storage', applySession);
    };
  }, []);

  const loadBookings = useCallback(async () => {
    setErrorMsg(null);
    try {
      const res = await fetch('/api/bookings', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Failed to load reservations.');
        setIsLoading(false);
        return;
      }
      setBookings(Array.isArray(data.bookings) ? data.bookings : []);
      setIsLoading(false);
    } catch {
      setErrorMsg('Unable to reach /api/bookings.');
      setIsLoading(false);
    }
  }, []);

  const loadPaymentLogs = useCallback(async () => {
    try {
      const res = await fetch('/api/payments/log', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.logs)) {
        setPaymentLogs(data.logs as PaymentLogEntry[]);
      }
    } catch {
      // Keep current payment logs on network error
    }
  }, []);

  const loadUnits = useCallback(async () => {
    try {
      const res = await fetch('/api/properties', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.units) && data.units.length > 0) {
          setUnits(data.units as PropertyUnit[]);
        }
      }
    } catch {
      // Keep catalog
    }
  }, []);

  const loadServiceRequests = useCallback(async () => {
    try {
      const res = await fetch('/api/service-requests', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.requests)) {
          setServiceRequests(data.requests as HospitalityServiceRequest[]);
        }
      }
    } catch {
      // Keep current list on network error
    }
  }, []);

  const loadMenuChart = useCallback(async () => {
    try {
      const res = await fetch('/api/menu-chart?includeUnavailable=true', {
        cache: 'no-store',
      });
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.items)) {
        setMenuChartItems(data.items as MenuChartItem[]);
      }
    } catch {
      // Keep current menu chart list
    }
  }, []);

  const loadInternalMessages = useCallback(async () => {
    try {
      const res = await fetch('/api/messages', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.messages)) {
          setInternalMessages((prev) => {
            const incoming = data.messages as FloatingInternalMessage[];
            const byId = new Map<string, FloatingInternalMessage>();
            for (const m of incoming) byId.set(m.id, m);
            for (const m of prev) {
              if (!byId.has(m.id)) byId.set(m.id, m);
            }
            return Array.from(byId.values());
          });
        }
      }
    } catch {
      // Keep current messages
    }
  }, []);

  const loadPermissionsMatrix = useCallback(
    async (roleToSync?: Exclude<StaffRole, 'SUPER_ADMIN'>) => {
      try {
        const res = await fetch('/api/permissions', { cache: 'no-store' });
        const localStored = readStoredRoleMatrix();
        const tabPermSet = new Set<string>(
          ADMIN_PAGE_DEFINITIONS.map((item) => item.permission).filter(
            (p): p is RbacPermission => Boolean(p)
          )
        );

        const incoming = res.ok
          ? (((await res.json())?.roles ?? {}) as Partial<
              Record<StaffRole, RbacPermission[]>
            >)
          : {};

        const merged = {} as Record<StaffRole, RbacPermission[]>;
        const allRoles: StaffRole[] = [
          ...CONFIGURABLE_STAFF_ROLES,
          'SUPER_ADMIN',
        ];

        for (const r of allRoles) {
          if (r === 'SUPER_ADMIN') {
            merged[r] = [...ALL_RBAC_PERMISSIONS];
            continue;
          }
          const serverList = incoming[r] ?? [];
          const storedList = localStored[r] ?? [];
          const preservedTabs = storedList.filter((p) =>
            tabPermSet.has(p as string)
          );
          const combined =
            storedList.length > 0
              ? [
                  ...storedList,
                  ...serverList.filter((p) => !tabPermSet.has(p as string)),
                ]
              : [...serverList, ...preservedTabs];
          merged[r] = Array.from(new Set<RbacPermission>(combined));
        }

        setRoleMatrix(merged);
        writeStoredRoleMatrix(merged);
        const activeTarget = roleToSync ?? selectedConfigRole;
        setDraftPermissions([...(merged[activeTarget] ?? [])]);
      } catch {
        const localStored = readStoredRoleMatrix();
        setRoleMatrix(localStored);
        const activeTarget = roleToSync ?? selectedConfigRole;
        setDraftPermissions([...(localStored[activeTarget] ?? [])]);
      }
    },
    [selectedConfigRole]
  );

  const loadStaffInventoryAndLogs = useCallback(async () => {
    try {
      const [staffRes, invRes, logRes] = await Promise.all([
        fetch('/api/staff', { cache: 'no-store' }),
        fetch('/api/inventory', { cache: 'no-store' }),
        fetch('/api/audit-logs', { cache: 'no-store' }),
      ]);

      if (staffRes.ok) {
        const sData = await staffRes.json();
        if (Array.isArray(sData.users)) setStaffUsers(sData.users);
      }
      if (invRes.ok) {
        const iData = await invRes.json();
        if (Array.isArray(iData.items)) {
          setInventoryItems((prev) =>
            (iData.items as InventoryItem[]).map((item) => {
              const existing = prev.find(
                (p) => p.sku === item.sku && p.location === item.location
              );
              return {
                ...item,
                salesPriceNGN: existing?.salesPriceNGN ?? 0,
              };
            })
          );
        }
      }
      if (logRes.ok) {
        const lData = await logRes.json();
        if (Array.isArray(lData.logs)) setAuditLogs(lData.logs);
      }
    } catch {
      // Keep current state on network error
    }
  }, []);

  const loadCurrencies = useCallback(async () => {
    try {
      const res = await fetch('/api/currencies', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        if (data?.rates?.USD > 0) {
          setNgnPerUsd(String(Math.round(1 / data.rates.USD)));
        }
        if (data?.rates?.EUR > 0) {
          setNgnPerEur(String(Math.round(1 / data.rates.EUR)));
        }
        if (data?.rates?.GBP > 0) {
          setNgnPerGbp(String(Math.round(1 / data.rates.GBP)));
        }
      }
    } catch {
      // Keep currency inputs
    }
  }, []);

  const refreshAllAdminData = useCallback(() => {
    void loadBookings();
    void loadPaymentLogs();
    void loadUnits();
    void loadServiceRequests();
    void loadMenuChart();
    void loadInternalMessages();
    void loadStaffInventoryAndLogs();
    void loadPurchaseData();
    void loadPermissionsMatrix();
    void loadCurrencies();
  }, [
    loadBookings,
    loadPaymentLogs,
    loadUnits,
    loadServiceRequests,
    loadMenuChart,
    loadInternalMessages,
    loadStaffInventoryAndLogs,
    loadPurchaseData,
    loadPermissionsMatrix,
    loadCurrencies,
  ]);

  useEffect(() => {
    if (!activeStaff) return;
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      refreshAllAdminData();
    });

    const pollId = window.setInterval(() => {
      if (!active) return;
      void loadInternalMessages();
      void loadPaymentLogs();
    }, 4000);

    return () => {
      active = false;
      window.clearInterval(pollId);
    };
  }, [activeStaff, refreshAllAdminData, loadInternalMessages, loadPaymentLogs]);

  const handleSaveMenuItem = async (e: React.FormEvent) => {
    e.preventDefault();
    setMenuNotice(null);
    if (!canManageMenuChart) {
      setMenuNotice(
        'Permission required: Ask Super Admin to grant TAB_MENU_CHART or MANAGE_MENU_CHART.'
      );
      return;
    }

    const cleanName = menuName.trim();
    const parsedPrice = Math.max(0, Math.round(Number(menuPriceNGN) || 0));
    if (!cleanName) {
      setMenuNotice('Enter a menu name.');
      return;
    }

    const method = editingMenuId ? 'PATCH' : 'POST';
    const payload = {
      ...(editingMenuId ? { id: editingMenuId } : {}),
      name: cleanName,
      department: menuDepartment,
      priceNGN: parsedPrice,
      description: menuDescription.trim(),
      isAvailable: menuAvailable,
      actorEmail: activeStaff?.email,
      actorRole: activeStaff?.role,
    };

    try {
      const res = await fetch('/api/menu-chart', {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setMenuNotice(data.error || 'Could not save menu item.');
        return;
      }

      setEditingMenuId(null);
      setMenuName('');
      setMenuPriceNGN('10000');
      setMenuDescription('');
      setMenuAvailable(true);
      await loadMenuChart();
      setMenuNotice(
        editingMenuId
          ? `Updated "${cleanName}" (Price: NGN ${parsedPrice.toLocaleString()}).`
          : `Created "${cleanName}" (Price: NGN ${parsedPrice.toLocaleString()}).`
      );
    } catch {
      setMenuNotice('Network error saving menu item.');
    }
  };

  const handleStartEditMenuItem = (item: MenuChartItem) => {
    setEditingMenuId(item.id);
    setMenuName(item.name);
    setMenuDepartment(item.department);
    setMenuPriceNGN(String(item.priceNGN));
    setMenuDescription(item.description);
    setMenuAvailable(item.isAvailable);
    setMenuNotice(
      `Editing "${item.name}" — update name, department, price, or availability and click Save Edit.`
    );
  };

  const handleToggleMenuAvailability = async (item: MenuChartItem) => {
    setMenuNotice(null);
    if (!canManageMenuChart) {
      setMenuNotice('Permission required: Ask Super Admin for Menu Chart access.');
      return;
    }

    try {
      const res = await fetch('/api/menu-chart', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: item.id,
          isAvailable: !item.isAvailable,
          actorEmail: activeStaff?.email,
          actorRole: activeStaff?.role,
        }),
      });
      if (res.ok) {
        await loadMenuChart();
        setMenuNotice(
          `${item.name} is now ${!item.isAvailable ? 'AVAILABLE' : 'HIDDEN'} on the guest Menu Chart.`
        );
      }
    } catch {
      setMenuNotice('Network error updating menu availability.');
    }
  };

  const handleDeleteMenuItem = async (id: string) => {
    setMenuNotice(null);
    if (!canManageMenuChart) {
      setMenuNotice('Permission required: Ask Super Admin for Menu Chart access.');
      return;
    }

    try {
      const res = await fetch(`/api/menu-chart?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id,
          actorEmail: activeStaff?.email,
          actorRole: activeStaff?.role,
        }),
      });
      if (res.ok) {
        if (editingMenuId === id) {
          setEditingMenuId(null);
          setMenuName('');
          setMenuDescription('');
        }
        await loadMenuChart();
        setMenuNotice('Menu item deleted.');
      }
    } catch {
      setMenuNotice('Network error deleting menu item.');
    }
  };

  const lowStockAlerts = useMemo(() => {
    return inventoryItems.filter((item) => {
      if (
        effectiveLocationFilter !== 'All' &&
        item.location !== effectiveLocationFilter
      ) {
        return false;
      }
      return item.quantity <= item.reorderLevel;
    });
  }, [inventoryItems, effectiveLocationFilter]);

  const handleQuickPoDraftForLowStock = (item: InventoryRowWithPrice) => {
    const reorderGap = Math.max(1, item.reorderLevel * 2 - item.quantity);
    setPoLocation(item.location);
    setPoItemsSummary(
      `${item.sku} - ${item.name} (${item.department}, +${reorderGap} ${item.unitLabel})`
    );
    setPoAmountNGN(String(Math.max(1000, reorderGap * 1000)));
    setPurchaseSubTab('purchase-orders');
    setActivePage('purchase');
    setPurchaseNotice(
      `Pre-filled Purchase Order draft for ${item.name} (${item.location} • ${item.department}).`
    );
  };

  const getInvoicePaidAndBalance = useCallback(
    (inv: PurchaseInvoiceRecord) => {
      const recordedPaymentsSum = supplierPayments
        .filter(
          (p) =>
            p.invoiceNumber.trim().toUpperCase() ===
            inv.invoiceNumber.trim().toUpperCase()
        )
        .reduce((sum, p) => sum + p.amountNGN, 0);
      const creditApplied = inv.creditAppliedNGN ?? 0;
      const paidNGN = Math.max(inv.paidAmountNGN ?? 0, recordedPaymentsSum);
      const balanceNGN = Math.max(0, inv.amountNGN - paidNGN - creditApplied);
      return { paidNGN, creditApplied, balanceNGN };
    },
    [supplierPayments]
  );

  const branchSnapshots = useMemo(() => {
    return allowedBranchLocations.map((branch) => {
      const revenueNGN = bookings
        .filter(
          (b) =>
            b.unit.location === branch &&
            (b.status === 'CONFIRMED' ||
              (b.status as ReservationLifecycleStatus) === 'CHECKED_IN' ||
              b.status === 'COMPLETED')
        )
        .reduce((sum, b) => sum + b.quote.totalAmountNGN, 0);

      const branchInvoiceNumbers = new Set(
        purchaseInvoices
          .filter((inv) => inv.location === branch)
          .map((inv) => inv.invoiceNumber.trim().toUpperCase())
      );

      const expensesNGN = supplierPayments
        .filter(
          (p) =>
            p.invoiceNumber &&
            branchInvoiceNumbers.has(p.invoiceNumber.trim().toUpperCase())
        )
        .reduce((sum, p) => sum + p.amountNGN, 0);

      return {
        branch,
        phone: BRANCH_PHONE_LINES[branch],
        revenueNGN,
        expensesNGN,
        netNGN: revenueNGN - expensesNGN,
      };
    });
  }, [allowedBranchLocations, bookings, purchaseInvoices, supplierPayments]);

  const {
    folioServiceRequests,
    folioBilledRequests,
    folioPaidUpfrontRequests,
  } = useMemo(() => {
    if (!selectedBooking) {
      return {
        folioServiceRequests: [] as HospitalityServiceRequest[],
        folioBilledRequests: [] as HospitalityServiceRequest[],
        folioPaidUpfrontRequests: [] as HospitalityServiceRequest[],
      };
    }

    const guestLower = selectedBooking.guest.fullName.trim().toLowerCase();
    const guestFirst = guestLower.split(/\s+/)[0] ?? '';
    const unitLower = selectedBooking.unit.name.trim().toLowerCase();
    const unitNorm = normalizeToken(unitLower);
    const codeNorm = normalizeToken(selectedBooking.unit.unitCode);
    const roomNumMatch = selectedBooking.unit.name.match(/(\d+)\s*$/);
    const roomNum = roomNumMatch ? roomNumMatch[1] : '';
    const refUpper = selectedBooking.bookingReference.trim().toUpperCase();

    const matched = serviceRequests.filter((req) => {
      if (
        req.bookingReference &&
        req.bookingReference.trim().toUpperCase() === refUpper
      ) {
        return true;
      }
      if (req.location !== selectedBooking.unit.location) return false;

      const reqGuest = req.guestName.trim().toLowerCase();
      const reqRoom = req.roomOrApartment.trim().toLowerCase();
      const reqRoomNorm = normalizeToken(reqRoom);

      const matchesExactGuest = guestLower.length > 0 && reqGuest === guestLower;
      const matchesFirstNameSameRoom =
        guestFirst.length > 2 &&
        reqGuest === guestFirst &&
        ((roomNum.length > 0 && reqRoomNorm.includes(roomNum)) ||
          (codeNorm.length > 0 && reqRoomNorm.includes(codeNorm)));

      const matchesRoomToken =
        (unitNorm.length > 0 &&
          (reqRoomNorm.includes(unitNorm) || unitNorm.includes(reqRoomNorm))) ||
        (codeNorm.length > 0 && reqRoomNorm.includes(codeNorm)) ||
        (roomNum.length > 0 && reqRoomNorm === roomNum);

      return matchesExactGuest || matchesFirstNameSameRoom || matchesRoomToken;
    });

    const billed = matched.filter(
      (req) =>
        req.paymentMode !== 'PAID_UPFRONT' && req.billedToGuestBill !== false
    );
    const paidUpfront = matched.filter(
      (req) =>
        req.paymentMode === 'PAID_UPFRONT' || req.billedToGuestBill === false
    );

    return {
      folioServiceRequests: matched,
      folioBilledRequests: billed,
      folioPaidUpfrontRequests: paidUpfront,
    };
  }, [selectedBooking, serviceRequests]);

  const folioDeptTotalsNGN = useMemo(() => {
    const totals: Record<ServiceDepartment, number> = {
      'Room Service': 0,
      Bar: 0,
      Kitchen: 0,
    };
    for (const srv of folioBilledRequests) {
      totals[srv.department] =
        (totals[srv.department] || 0) + (srv.estimatedTotalNGN || 0);
    }
    return totals;
  }, [folioBilledRequests]);

  const openFolioTicketsCount = useMemo(() => {
    return folioServiceRequests.filter((r) => r.status !== 'DELIVERED').length;
  }, [folioServiceRequests]);

  const folioServiceTotalNGN = useMemo(() => {
    return folioBilledRequests.reduce(
      (sum, r) => sum + (r.estimatedTotalNGN || 0),
      0
    );
  }, [folioBilledRequests]);

  const folioPaidUpfrontTotalNGN = useMemo(() => {
    return folioPaidUpfrontRequests.reduce(
      (sum, r) => sum + (r.estimatedTotalNGN || 0),
      0
    );
  }, [folioPaidUpfrontRequests]);

  const handleCopyFolioSummary = async () => {
    if (!selectedBooking) return;
    const effectiveServiceNGN = billServiceToStay ? folioServiceTotalNGN : 0;
    const summaryText = [
      `Abmato Vacation Home - Guest Folio (${selectedBooking.bookingReference})`,
      `Guest: ${selectedBooking.guest.fullName} (${selectedBooking.guest.email} • ${selectedBooking.guest.phone})`,
      `Property: ${selectedBooking.unit.name} (${selectedBooking.unit.location} • ${selectedBooking.unit.unitCode})`,
      `Stay: ${selectedBooking.quote.checkIn} to ${selectedBooking.quote.checkOut} (${selectedBooking.quote.nights}n, ${selectedBooking.quote.guests} guests)`,
      `Accommodation Paid (${selectedBooking.gateway}): ${formatMoneyFromNGN(selectedBooking.quote.totalAmountNGN, currency)}`,
      `Department Service (${billServiceToStay ? 'Billed' : 'Complimentary'}): ${formatMoneyFromNGN(effectiveServiceNGN, currency)}`,
      `Paid Upfront Menu Orders (Not Re-Billed): ${formatMoneyFromNGN(folioPaidUpfrontTotalNGN, currency)}`,
    ].join('\n');

    try {
      await navigator.clipboard.writeText(summaryText);
      setFolioCopiedMsg('Folio summary copied to clipboard.');
    } catch {
      setFolioCopiedMsg('Unable to copy automatically; use Print Folio.');
    }
  };

  const handleFolioPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.stopPropagation();
    setIsFolioDragging(true);
    folioDragStartRef.current = {
      pointerX: e.clientX,
      pointerY: e.clientY,
      originX: folioOffset.x,
      originY: folioOffset.y,
    };
  };

  useEffect(() => {
    if (!isFolioDragging) return;

    const handleWindowPointerMove = (e: PointerEvent) => {
      const start = folioDragStartRef.current;
      if (!start) return;
      setFolioOffset({
        x: start.originX + (e.clientX - start.pointerX),
        y: start.originY + (e.clientY - start.pointerY),
      });
    };

    const handleWindowPointerUp = () => {
      folioDragStartRef.current = null;
      setIsFolioDragging(false);
    };

    window.addEventListener('pointermove', handleWindowPointerMove);
    window.addEventListener('pointerup', handleWindowPointerUp);
    window.addEventListener('pointercancel', handleWindowPointerUp);

    return () => {
      window.removeEventListener('pointermove', handleWindowPointerMove);
      window.removeEventListener('pointerup', handleWindowPointerUp);
      window.removeEventListener('pointercancel', handleWindowPointerUp);
    };
  }, [isFolioDragging]);

  const filteredAuditLogs = useMemo(() => {
    return auditLogs.filter((log) => {
      if (effectiveLocationFilter !== 'All') {
        const branchLower = effectiveLocationFilter.toLowerCase();
        const detailsLower = `${log.details} ${log.entityId}`.toLowerCase();
        const isOwnAction =
          activeStaff &&
          log.actorEmail.toLowerCase() === activeStaff.email.toLowerCase();
        if (!isOwnAction && !detailsLower.includes(branchLower)) {
          return false;
        }
      }
      if (
        auditActionFilter !== 'ALL' &&
        log.action.toUpperCase() !== auditActionFilter.toUpperCase()
      ) {
        return false;
      }
      if (searchTerm.trim()) {
        const q = searchTerm.trim().toLowerCase();
        const hay =
          `${log.actorEmail} ${log.actorRole} ${log.action} ${log.entityType} ${log.entityId} ${log.details}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [auditLogs, effectiveLocationFilter, activeStaff, auditActionFilter, searchTerm]);

  const filteredPaymentLogs = useMemo(() => {
    return paymentLogs.filter((entry) => {
      if (
        effectiveLocationFilter !== 'All' &&
        entry.location &&
        entry.location.toLowerCase() !== effectiveLocationFilter.toLowerCase()
      ) {
        return false;
      }
      if (
        paymentSourceFilter !== 'All' &&
        entry.source !== paymentSourceFilter
      ) {
        return false;
      }
      if (
        paymentStatusFilter !== 'All' &&
        entry.status !== paymentStatusFilter
      ) {
        return false;
      }
      if (searchTerm.trim()) {
        const q = searchTerm.trim().toLowerCase();
        const hay = `${entry.paymentReference} ${entry.bookingReference ?? ''} ${entry.guestName ?? ''} ${entry.guestEmail ?? ''} ${entry.location ?? ''} ${entry.channel ?? ''} ${entry.source} ${entry.status}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    paymentLogs,
    effectiveLocationFilter,
    paymentSourceFilter,
    paymentStatusFilter,
    searchTerm,
  ]);

  const handleSendInternalMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsgStatus(null);
    if (!activeStaff || !msgBody.trim()) {
      setMsgStatus('Enter a message before sending.');
      return;
    }

    const targetLoc: LocationName | 'ALL' = hasAllLocationAccess
      ? msgLocation
      : assignedBranch ?? 'Abuja';

    await sendInternalMessage({
      recipientEmail: msgRecipient,
      location: targetLoc,
      subject: msgSubject,
      body: msgBody,
    });

    await loadInternalMessages();
    setMsgBody('');
    setMsgStatus(`Message sent to ${msgRecipient.trim() || 'ALL_STAFF'}.`);
  };

  const handleCreateStockItemInList = async (e: React.FormEvent) => {
    e.preventDefault();
    setInvMessage(null);
    if (!canManageInventory) {
      setInvMessage('Permission required: MANAGE_INVENTORY is required.');
      return;
    }
    const cleanName = masterName.trim();
    if (!cleanName) {
      setInvMessage('Enter an item name to add to the Item List.');
      return;
    }
    const seq = nextSeq();
    const cleanSku =
      masterSku.trim().toUpperCase() ||
      `ABM-ITM-${cleanName
        .replace(/[^A-Za-z0-9]+/g, '-')
        .slice(0, 10)
        .toUpperCase()}-${seq}`;
    const reorderNum = Math.max(0, Math.round(Number(masterReorderLevel) || 0));
    const salesPriceNum = Math.max(
      0,
      Math.round(Number(masterSalesPriceNGN) || 0)
    );
    const cleanUnit = masterUnitLabel.trim() || 'units';

    const entry: StockItemCatalogEntry = {
      id: `CAT-${seq}`,
      sku: cleanSku,
      name: cleanName,
      department: masterDepartment,
      unitLabel: cleanUnit,
      reorderLevel: reorderNum,
      defaultSalesPriceNGN: salesPriceNum,
    };

    setStockItemList((prev) => [entry, ...prev]);
    setSelectedMasterItemId(entry.id);
    setSelectedInvoiceCatalogItemId(entry.id);
    setInvSku(entry.sku);
    setInvName(entry.name);
    setInvDepartment(entry.department);
    setInvUnitLabel(entry.unitLabel);
    setInvSalesPriceNGN(String(entry.defaultSalesPriceNGN));
    setLineSku(entry.sku);
    setLineName(entry.name);
    setLineDepartment(entry.department);
    setLineUnitLabel(entry.unitLabel);
    setLineUnitPriceNGN(String(entry.defaultSalesPriceNGN));
    setMasterSku('');
    setMasterName('');
    setMasterSalesPriceNGN('0');
    await persistPurchaseMutation('item-list', entry, 'POST');
    setInvMessage(
      `Added "${entry.name}" (${entry.sku}) to Item List — persisted and available in Stock & Supplier Invoices.`
    );
  };

  const handleSelectStockItemFromList = (itemId: string) => {
    setSelectedMasterItemId(itemId);
    const found = stockItemList.find((it) => it.id === itemId);
    if (!found) return;
    setInvSku(found.sku);
    setInvName(found.name);
    setInvDepartment(found.department);
    setInvUnitLabel(found.unitLabel);
    setInvSalesPriceNGN(String(found.defaultSalesPriceNGN));
  };

  const handleSelectInvoiceCatalogItem = (itemId: string) => {
    setSelectedInvoiceCatalogItemId(itemId);
    const catalogMatch = stockItemList.find((it) => it.id === itemId);
    if (catalogMatch) {
      setLineSku(catalogMatch.sku);
      setLineName(catalogMatch.name);
      setLineDepartment(catalogMatch.department);
      setLineUnitLabel(catalogMatch.unitLabel);
      setLineUnitPriceNGN(String(catalogMatch.defaultSalesPriceNGN));
      return;
    }
    const invMatch = inventoryItems.find((it) => it.id === itemId);
    if (invMatch) {
      setLineSku(invMatch.sku);
      setLineName(invMatch.name);
      setLineDepartment(invMatch.department);
      setLineUnitLabel(invMatch.unitLabel);
      setLineUnitPriceNGN(String(invMatch.salesPriceNGN ?? 0));
    }
  };

  const handleDoubleClickRowPrice = (unit: PropertyUnit) => {
    setUnitStatusMsg(null);
    if (!canEditRoomOrUnitPrice) {
      setUnitStatusMsg(
        'Permission required: Ask Super Admin to grant EDIT_ROOM_PRICE or EDIT_UNIT_PRICE to edit row prices.'
      );
      return;
    }

    setNewLocation(unit.location);
    setNewApartmentName(unit.apartmentName || `Abmato ${unit.location}`);
    setNewUnitCode(unit.unitCode);
    setNewRoomName(unit.name);
    setNewCategory(unit.category);
    setNewNightlyRateNGN(String(unit.nightlyRateNGN));
    setDiscountPercent('0');
    setUnitStatusMsg(
      `Loaded ${unit.name} (${unit.unitCode}) into top editor — update rate and click SAVE ROOM / UNIT.`
    );
  };

  const handleDoubleClickInventorySalesPrice = (item: InventoryRowWithPrice) => {
    setInvMessage(null);
    if (!canManageInventory) {
      setInvMessage(
        'Permission required: Ask Super Admin to grant MANAGE_INVENTORY to edit inventory stock & sales price.'
      );
      return;
    }

    setInvSku(item.sku);
    setInvName(item.name);
    setInvDepartment(item.department);
    setInvLocation(item.location);
    setInvQty(String(item.quantity));
    setInvUnitLabel(item.unitLabel);
    setInvSalesPriceNGN(String(item.salesPriceNGN ?? 0));
    setInvMessage(
      `Loaded ${item.name} (${item.sku}) into top inventory editor — update sales price or stock and click SAVE STOCK.`
    );
  };

  const handleStartEditStaff = (user: StaffUser) => {
    setStaffMessage(null);
    if (!canManageStaff) {
      setStaffMessage('Forbidden: MANAGE_STAFF permission required.');
      return;
    }
    setEditingStaffId(user.id);
    setEditStaffName(user.fullName);
    setEditStaffEmail(user.email);
    setEditStaffRole(user.role);
    setEditStaffLocation(user.location);
  };

  const handleSaveEditedStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    setStaffMessage(null);
    if (!editingStaffId) return;
    if (!canManageStaff) {
      setStaffMessage('Forbidden: MANAGE_STAFF permission required.');
      return;
    }

    try {
      const res = await fetch('/api/staff', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: editingStaffId,
          fullName: editStaffName.trim(),
          email: editStaffEmail.trim(),
          role: editStaffRole,
          location: editStaffLocation,
          actorEmail: activeStaff?.email,
          actorRole: activeStaff?.role,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStaffMessage(data.error || 'Could not update staff account.');
        return;
      }
      setStaffUsers((prev) =>
        prev.map((u) =>
          u.id === editingStaffId
            ? {
                ...u,
                fullName: editStaffName.trim(),
                email: editStaffEmail.trim(),
                role: editStaffRole,
                location: editStaffLocation,
              }
            : u
        )
      );
      setEditingStaffId(null);
      setStaffMessage(data.message || 'Staff account updated.');
      await loadStaffInventoryAndLogs();
      await refreshMessengerData();
    } catch {
      setStaffUsers((prev) =>
        prev.map((u) =>
          u.id === editingStaffId
            ? {
                ...u,
                fullName: editStaffName.trim(),
                email: editStaffEmail.trim(),
                role: editStaffRole,
                location: editStaffLocation,
              }
            : u
        )
      );
      setEditingStaffId(null);
      setStaffMessage('Staff account updated.');
    }
  };

  const handleToggleStaffActive = async (user: StaffUser) => {
    setStaffMessage(null);
    if (!canManageStaff) {
      setStaffMessage('Forbidden: MANAGE_STAFF permission required.');
      return;
    }
    const nextActive = !user.isActive;
    try {
      await fetch('/api/staff', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: user.id,
          isActive: nextActive,
          actorEmail: activeStaff?.email,
          actorRole: activeStaff?.role,
        }),
      });
    } catch {
      // Update local state
    }
    setStaffUsers((prev) =>
      prev.map((u) => (u.id === user.id ? { ...u, isActive: nextActive } : u))
    );
    setStaffMessage(
      `${user.email} ${nextActive ? 'activated' : 'deactivated'}.`
    );
  };

  const handleChangeStaffPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setStaffMessage(null);
    if (!passwordTargetId) return;
    if (!canManageStaff) {
      setStaffMessage('Forbidden: MANAGE_STAFF permission required.');
      return;
    }
    if (newPasswordInput.trim().length < 6) {
      setStaffMessage('New password must be at least 6 characters.');
      return;
    }

    try {
      const res = await fetch('/api/staff', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: passwordTargetId,
          password: newPasswordInput.trim(),
          actorEmail: activeStaff?.email,
          actorRole: activeStaff?.role,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStaffMessage(data.error || 'Could not update staff password.');
        return;
      }
      setStaffMessage(
        data.message || 'Password updated for selected staff account.'
      );
      setPasswordTargetId(null);
      setNewPasswordInput('');
      await loadStaffInventoryAndLogs();
    } catch {
      setStaffMessage('Network error updating staff password.');
    }
  };

  const handleDeleteStaffUser = async (user: StaffUser) => {
    setStaffMessage(null);
    if (!canManageStaff) {
      setStaffMessage('Forbidden: MANAGE_STAFF permission required.');
      return;
    }
    if (user.email === activeStaff?.email) {
      setStaffMessage('You cannot delete your own active signed-in account.');
      return;
    }

    try {
      await fetch(`/api/staff?id=${encodeURIComponent(user.id)}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: user.id,
          actorEmail: activeStaff?.email,
          actorRole: activeStaff?.role,
        }),
      });
    } catch {
      // Remove locally
    }
    setStaffUsers((prev) => prev.filter((u) => u.id !== user.id));
    setStaffMessage(`Deleted staff account ${user.email}.`);
  };

  const handleReservationLifecycleAction = async (
    bookingReference: string,
    nextStatus: ReservationLifecycleStatus
  ) => {
    setBookingActionMsg(null);
    const apiAction =
      nextStatus === 'CANCELLED'
        ? 'CANCEL'
        : nextStatus === 'COMPLETED'
        ? 'COMPLETE'
        : nextStatus === 'CONFIRMED'
        ? 'CONFIRM'
        : undefined;

    try {
      await fetch(`/api/bookings/${encodeURIComponent(bookingReference)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          apiAction ? { action: apiAction } : { status: nextStatus }
        ),
      });
    } catch {
      // Update UI state on network failure
    }

    setBookings((prev) =>
      prev.map((b) =>
        b.bookingReference === bookingReference
          ? ({ ...b, status: nextStatus } as BookingRecord)
          : b
      )
    );

    if (selectedBooking?.bookingReference === bookingReference) {
      setSelectedBooking((prev) =>
        prev ? ({ ...prev, status: nextStatus } as BookingRecord) : null
      );
    }

    const billingModeLabel =
      nextStatus === 'COMPLETED' && folioServiceTotalNGN > 0
        ? ` (${billServiceToStay ? 'Service Billed to Stay' : 'Service Complimentary'})`
        : '';

    setBookingActionMsg(
      `Reservation ${bookingReference} updated to ${nextStatus}${billingModeLabel}.`
    );
  };

  const raiseInventoryStockFromSupplierInvoice = async (params: {
    sku: string;
    name: string;
    department: InventoryItem['department'];
    location: LocationName;
    addedQty: number;
    unitLabel: string;
    salesPriceNGN?: number;
    existingItem?: InventoryRowWithPrice;
  }) => {
    const baseQty = params.existingItem ? params.existingItem.quantity : 0;
    const nextQty = baseQty + Math.max(0, params.addedQty);
    const cleanSku =
      params.sku.trim().toUpperCase() ||
      `ABM-INV-${params.name
        .trim()
        .replace(/[^A-Za-z0-9]+/g, '-')
        .slice(0, 12)
        .toUpperCase()}`;
    const catalogMatch = stockItemList.find(
      (cat) => cat.sku.toUpperCase() === cleanSku
    );
    const resolvedSalesPrice =
      typeof params.salesPriceNGN === 'number'
        ? params.salesPriceNGN
        : params.existingItem?.salesPriceNGN ??
          catalogMatch?.defaultSalesPriceNGN ??
          0;
    const resolvedReorder =
      params.existingItem?.reorderLevel ?? catalogMatch?.reorderLevel ?? 5;

    setInventoryItems((prev) => {
      const idx = prev.findIndex(
        (it) =>
          it.sku.toUpperCase() === cleanSku && it.location === params.location
      );
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = {
          ...copy[idx],
          name: params.name.trim() || copy[idx].name,
          quantity: nextQty,
          salesPriceNGN: resolvedSalesPrice,
          unitLabel: params.unitLabel.trim() || copy[idx].unitLabel,
          updatedAt: '2026-12-15T16:20:00.000Z',
        };
        return copy;
      }
      const created: InventoryRowWithPrice = {
        id: `INV-${cleanSku}-${params.location}`,
        sku: cleanSku,
        name: params.name.trim(),
        department: params.department,
        location: params.location,
        quantity: nextQty,
        salesPriceNGN: resolvedSalesPrice,
        reorderLevel: resolvedReorder,
        unitLabel: params.unitLabel.trim() || 'units',
        updatedAt: '2026-12-15T16:20:00.000Z',
      };
      return [created, ...prev];
    });

    try {
      await fetch('/api/inventory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sku: cleanSku,
          name: params.name.trim(),
          department: params.department,
          location: params.location,
          quantity: nextQty,
          unitLabel: params.unitLabel.trim() || 'units',
          actorEmail: activeStaff?.email,
          actorRole: activeStaff?.role,
        }),
      });
    } catch {
      // Local inventory state already updated
    }
  };

  const adjustInventoryForPurchaseReturn = async (
    location: LocationName,
    itemsSummary: string
  ): Promise<string[]> => {
    const lowerSummary = itemsSummary.toLowerCase();
    const matched = inventoryItems.filter((item) => {
      if (item.location !== location) return false;
      const skuLower = item.sku.trim().toLowerCase();
      const nameLower = item.name.trim().toLowerCase();
      return (
        (skuLower.length > 0 && lowerSummary.includes(skuLower)) ||
        (nameLower.length > 0 && lowerSummary.includes(nameLower))
      );
    });

    if (matched.length === 0) return [];

    const labels: string[] = [];
    const postList: Array<{
      sku: string;
      name: string;
      department: InventoryItem['department'];
      location: LocationName;
      nextQty: number;
      unitLabel: string;
    }> = [];

    setInventoryItems((prev) =>
      prev.map((item) => {
        if (!matched.some((m) => m.id === item.id)) return item;
        const nextQty = Math.max(0, item.quantity - 1);
        labels.push(`${item.name} (-1 ${item.unitLabel} -> ${nextQty})`);
        postList.push({
          sku: item.sku,
          name: item.name,
          department: item.department,
          location: item.location,
          nextQty,
          unitLabel: item.unitLabel,
        });
        return {
          ...item,
          quantity: nextQty,
          updatedAt: '2026-12-15T16:20:00.000Z',
        };
      })
    );

    for (const upd of postList) {
      try {
        await fetch('/api/inventory', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sku: upd.sku,
            name: upd.name,
            department: upd.department,
            location: upd.location,
            quantity: upd.nextQty,
            unitLabel: upd.unitLabel,
            actorEmail: activeStaff?.email,
            actorRole: activeStaff?.role,
          }),
        });
      } catch {
        // Local state already updated
      }
    }

    return labels;
  };

  const applyCreditNoteToSupplierInvoices = async (
    cn: SupplierCreditNoteRecord
  ): Promise<string | null> => {
    const targetInvoice = purchaseInvoices.find((inv) => {
      const sameSupplier =
        (cn.supplierId && inv.supplierId === cn.supplierId) ||
        (cn.supplierName &&
          inv.supplierName.toLowerCase() === cn.supplierName.toLowerCase());
      if (!sameSupplier || inv.status === 'PAID') return false;
      const { balanceNGN } = getInvoicePaidAndBalance(inv);
      return balanceNGN > 0;
    });

    if (!targetInvoice) return null;

    const { balanceNGN } = getInvoicePaidAndBalance(targetInvoice);
    const offsetNGN = Math.min(balanceNGN, cn.amountNGN);
    const nextCredit = (targetInvoice.creditAppliedNGN ?? 0) + offsetNGN;
    const nextBalance = Math.max(0, balanceNGN - offsetNGN);
    const nextStatus: PurchaseInvoiceRecord['status'] =
      nextBalance === 0
        ? 'PAID'
        : (targetInvoice.paidAmountNGN ?? 0) > 0
        ? 'PARTIAL'
        : 'UNPAID';

    const updatedInvoice: PurchaseInvoiceRecord = {
      ...targetInvoice,
      creditAppliedNGN: nextCredit,
      status: nextStatus,
    };

    setPurchaseInvoices((prev) =>
      prev.map((row) => (row.id === targetInvoice.id ? updatedInvoice : row))
    );
    await persistPurchaseMutation('invoice', updatedInvoice, 'PATCH');
    return `${targetInvoice.invoiceNumber} (-${formatMoneyFromNGN(
      offsetNGN,
      currency
    )} -> ${nextStatus})`;
  };

  const consumeInventoryForDeliveredService = async (
    req: HospitalityServiceRequest
  ): Promise<string[]> => {
    const summaryLower = req.itemsSummary.toLowerCase();
    const matchedRows = inventoryItems.filter((item) => {
      if (item.location !== req.location) return false;
      const skuMatch = item.sku.trim().toLowerCase();
      const nameMatch = item.name.trim().toLowerCase();
      return (
        (skuMatch.length > 0 && summaryLower.includes(skuMatch)) ||
        (nameMatch.length > 0 && summaryLower.includes(nameMatch))
      );
    });

    if (matchedRows.length === 0) return [];

    const adjustedLabels: string[] = [];
    const updatesToPost: Array<{
      sku: string;
      name: string;
      department: InventoryItem['department'];
      location: LocationName;
      nextQty: number;
      unitLabel: string;
    }> = [];

    setInventoryItems((prev) =>
      prev.map((item) => {
        const isMatch = matchedRows.some((m) => m.id === item.id);
        if (!isMatch) return item;
        const nextQty = Math.max(0, item.quantity - 1);
        adjustedLabels.push(`${item.name} (-1 ${item.unitLabel} -> ${nextQty})`);
        updatesToPost.push({
          sku: item.sku,
          name: item.name,
          department: item.department,
          location: item.location,
          nextQty,
          unitLabel: item.unitLabel,
        });
        return {
          ...item,
          quantity: nextQty,
          updatedAt: '2026-12-15T16:20:00.000Z',
        };
      })
    );

    for (const upd of updatesToPost) {
      try {
        await fetch('/api/inventory', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sku: upd.sku,
            name: upd.name,
            department: upd.department,
            location: upd.location,
            quantity: upd.nextQty,
            unitLabel: upd.unitLabel,
            actorEmail: activeStaff?.email,
            actorRole: activeStaff?.role,
          }),
        });
      } catch {
        // Keep updated local state
      }
    }

    return adjustedLabels;
  };

  const handleSelectConfigRole = (
    role: Exclude<StaffRole, 'SUPER_ADMIN'>
  ) => {
    const persistedMatrix = readStoredRoleMatrix();
    const mergedMatrix: Record<StaffRole, RbacPermission[]> = {
      ...persistedMatrix,
      ...roleMatrix,
      [selectedConfigRole]: [...draftPermissions],
    };
    setRoleMatrix(mergedMatrix);
    writeStoredRoleMatrix(mergedMatrix);
    setSelectedConfigRole(role);
    setDraftPermissions([...(mergedMatrix[role] ?? [])]);
    setPermissionMessage(null);
  };

  const handleToggleDraftPermission = (perm: RbacPermission) => {
    const exists = draftPermissions.includes(perm);
    const nextDraft = exists
      ? draftPermissions.filter((p) => p !== perm)
      : [...draftPermissions, perm];

    setDraftPermissions(nextDraft);
    setRoleMatrix((prevMatrix) => {
      const nextMatrix: Record<StaffRole, RbacPermission[]> = {
        ...prevMatrix,
        [selectedConfigRole]: nextDraft,
      };
      writeStoredRoleMatrix(nextMatrix);
      return nextMatrix;
    });
  };

  const handleSaveRolePermissions = async (e: React.FormEvent) => {
    e.preventDefault();
    setPermissionMessage(null);
    if (activeStaff?.role !== 'SUPER_ADMIN') {
      setPermissionMessage(
        'Forbidden: Only SUPER_ADMIN can configure user permission levels.'
      );
      return;
    }

    const updatedMatrix: Record<StaffRole, RbacPermission[]> = {
      ...roleMatrix,
      [selectedConfigRole]: [...draftPermissions],
    };
    setRoleMatrix(updatedMatrix);
    writeStoredRoleMatrix(updatedMatrix);

    try {
      const res = await fetch('/api/permissions', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          role: selectedConfigRole,
          permissions: draftPermissions,
          actorEmail: activeStaff.email,
          actorRole: activeStaff.role,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPermissionMessage(
          data.error || 'Could not update role permissions.'
        );
        await loadStaffInventoryAndLogs();
        return;
      }

      const tabPermSet = new Set<string>(
        ADMIN_PAGE_DEFINITIONS.map((item) => item.permission).filter(
          (p): p is RbacPermission => Boolean(p)
        )
      );
      const serverRolePerms = (data?.roles?.[selectedConfigRole] ??
        []) as RbacPermission[];
      const keptTabs = draftPermissions.filter((p) =>
        tabPermSet.has(p as string)
      );
      const finalRolePerms = Array.from(
        new Set<RbacPermission>([
          ...draftPermissions,
          ...serverRolePerms,
          ...keptTabs,
        ])
      );

      const syncedMatrix: Record<StaffRole, RbacPermission[]> = {
        ...updatedMatrix,
        ...(data?.roles ?? {}),
        [selectedConfigRole]: finalRolePerms,
      };
      setRoleMatrix(syncedMatrix);
      writeStoredRoleMatrix(syncedMatrix);
      setDraftPermissions(finalRolePerms);
      setPermissionMessage(
        data.message || `Updated permission level for ${selectedConfigRole}.`
      );
      await loadStaffInventoryAndLogs();
    } catch {
      setPermissionMessage(
        `Saved ${selectedConfigRole} permissions locally.`
      );
    }
  };

  const handleStaffLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginMessage(null);
    setLoginSubmitting(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: loginEmail, password: loginPassword }),
      });
      const data = await res.json();
      if (!res.ok || !data.user) {
        setLoginMessage(data.error || 'Invalid staff credentials.');
        setLoginSubmitting(false);
        return;
      }
      const signedInUser = data.user as StaffUser;
      setActiveStaff(signedInUser);
      setActiveStaffSession(signedInUser);
      setActivePage('rooms');
      setLoginPassword('');
      setLoginSubmitting(false);
    } catch {
      setLoginMessage('Network error during sign-in.');
      setLoginSubmitting(false);
    }
  };

  const handleStaffLogout = () => {
    setActiveStaff(null);
    setSelectedBooking(null);
    setLoginMessage(null);
    clearStaffSession();
  };

  const handleCreateStaffUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setStaffMessage(null);
    try {
      const res = await fetch('/api/staff', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: newStaffName,
          email: newStaffEmail,
          password: newStaffPassword,
          role: newStaffRole,
          location: newStaffLocation,
          actorEmail: activeStaff?.email,
          actorRole: activeStaff?.role,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStaffMessage(data.error || 'Could not create staff user.');
        await loadStaffInventoryAndLogs();
        return;
      }
      setNewStaffName('');
      setNewStaffEmail('');
      setNewStaffPassword('');
      setStaffMessage(data.message || 'Staff user created.');
      await loadStaffInventoryAndLogs();
      await refreshMessengerData();
    } catch {
      setStaffMessage('Network error creating staff user.');
    }
  };

  const handleSaveInventory = async (e: React.FormEvent) => {
    e.preventDefault();
    setInvMessage(null);
    const qtyNum = Math.max(0, Number(invQty) || 0);
    const salesPriceNum = Math.max(0, Number(invSalesPriceNGN) || 0);
    const targetLocation: LocationName = hasAllLocationAccess
      ? invLocation
      : assignedBranch ?? 'Abuja';

    try {
      const res = await fetch('/api/inventory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sku: invSku,
          name: invName,
          department: invDepartment,
          location: targetLocation,
          quantity: qtyNum,
          unitLabel: invUnitLabel,
          actorEmail: activeStaff?.email,
          actorRole: activeStaff?.role,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setInvMessage(data.error || 'Could not save inventory item.');
        await loadStaffInventoryAndLogs();
        return;
      }
      const cleanSku = invSku.trim().toUpperCase();
      setInventoryItems((prev) => {
        const idx = prev.findIndex(
          (it) =>
            it.sku.toUpperCase() === cleanSku && it.location === targetLocation
        );
        if (idx >= 0) {
          const copy = [...prev];
          copy[idx] = {
            ...copy[idx],
            name: invName.trim(),
            department: invDepartment,
            quantity: qtyNum,
            salesPriceNGN: salesPriceNum,
            unitLabel: invUnitLabel.trim() || 'units',
          };
          return copy;
        }
        return [
          {
            id: `INV-${cleanSku}-${targetLocation}`,
            sku: cleanSku,
            name: invName.trim(),
            department: invDepartment,
            location: targetLocation,
            quantity: qtyNum,
            salesPriceNGN: salesPriceNum,
            reorderLevel: 5,
            unitLabel: invUnitLabel.trim() || 'units',
            updatedAt: '2026-12-15T16:20:00.000Z',
          },
          ...prev,
        ];
      });
      setInvSku('');
      setInvName('');
      setInvSalesPriceNGN('0');
      setInvMessage(
        `${data.message || 'Inventory saved.'} Sales Price: NGN ${salesPriceNum.toLocaleString()}.`
      );
      await loadStaffInventoryAndLogs();
    } catch {
      setInvMessage('Network error saving inventory.');
    }
  };

  // Purchase Sub-Tab Handlers
  const handleCreateSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    setPurchaseNotice(null);
    const cleanName = supName.trim();
    if (!cleanName) {
      setPurchaseNotice('Please enter a supplier name.');
      return;
    }
    const seq = nextSeq();
    const id = `SUP-${seq}`;
    const code =
      supCode.trim().toUpperCase() ||
      `ABM-SUP-${String(suppliers.length + 1).padStart(3, '0')}`;
    const targetSupLocation: LocationName | 'ALL' = hasAllLocationAccess
      ? supLocation
      : assignedBranch ?? 'Abuja';
    const record: SupplierRecord = {
      id,
      code,
      name: cleanName,
      contactPerson: supContact.trim() || '',
      email: supEmail.trim() || '',
      phone: supPhone.trim() || '',
      location: targetSupLocation,
      category: supCategory.trim() || '',
      paymentTerms: supTerms.trim() || '',
      createdAt: '2026-12-15T16:20:00.000Z',
    };
    setSuppliers((prev) => [record, ...prev]);
    setPoSupplierId(id);
    setInvSupplierId(id);
    setPaySupplierId(id);
    setRetSupplierId(id);
    setCnSupplierId(id);
    setSupCode('');
    setSupName('');
    setSupContact('');
    setSupEmail('');
    setSupPhone('');
    await persistPurchaseMutation('supplier', record, 'POST');
    setPurchaseNotice(
      `Added supplier ${record.name} (${record.code}) and switched to Suppliers list.`
    );
    setPurchaseSubTab('suppliers');
  };

  const handleCreatePurchaseOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setPurchaseNotice(null);
    const amount = Number(poAmountNGN);
    if (!poItemsSummary.trim() || !Number.isFinite(amount) || amount <= 0) {
      setPurchaseNotice('Enter PO items summary and a positive NGN amount.');
      return;
    }
    const seq = nextSeq();
    const supplier =
      suppliers.find((s) => s.id === poSupplierId) ?? suppliers[0];
    const poNumber = `PO-2026-${1000 + seq}`;
    const targetPoLoc: LocationName = hasAllLocationAccess
      ? poLocation
      : assignedBranch ?? 'Abuja';
    const nextPo: PurchaseOrderRecord = {
      id: `PO-${seq}`,
      poNumber,
      supplierId: supplier?.id ?? '',
      supplierName: supplier?.name ?? '',
      location: targetPoLoc,
      itemsSummary: poItemsSummary.trim(),
      totalAmountNGN: Math.round(amount),
      status: 'ORDERED',
      createdAt: '2026-12-15T16:20:00.000Z',
    };
    setPurchaseOrders((prev) => [nextPo, ...prev]);
    setInvPoNumber(poNumber);
    setRetPoNumber(poNumber);
    setPoItemsSummary('');
    await persistPurchaseMutation('purchase-order', nextPo, 'POST');
    setPurchaseNotice(`Created purchase order ${poNumber}.`);
  };

  const handleAdvancePoStatus = async (
    id: string,
    nextStatus: PurchaseOrderRecord['status']
  ) => {
    const updated = purchaseOrders.find((po) => po.id === id);
    setPurchaseOrders((prev) =>
      prev.map((po) => (po.id === id ? { ...po, status: nextStatus } : po))
    );
    if (updated) {
      await persistPurchaseMutation(
        'purchase-order',
        { ...updated, status: nextStatus },
        'PATCH'
      );
    }
    setPurchaseNotice(`Updated purchase order status to ${nextStatus}.`);
  };

  const draftInvoiceTotalNGN = useMemo(() => {
    return draftInvoiceItems.reduce(
      (sum, item) => sum + item.quantity * item.unitPriceNGN,
      0
    );
  }, [draftInvoiceItems]);

  const handleAddDraftInvoiceItem = () => {
    setPurchaseNotice(null);
    const qty = Number(lineQty);
    const unitPrice = Number(lineUnitPriceNGN);
    const targetInvLoc: LocationName = hasAllLocationAccess
      ? pinvLocation
      : assignedBranch ?? 'Abuja';
    if (!lineName.trim() || !Number.isFinite(qty) || qty <= 0) {
      setPurchaseNotice('Enter an item name and a positive quantity to add.');
      return;
    }
    const seq = nextSeq();
    const cleanPrice =
      Number.isFinite(unitPrice) && unitPrice >= 0 ? Math.round(unitPrice) : 0;
    const cleanQty = Math.round(qty);
    const cleanSku =
      lineSku.trim().toUpperCase() ||
      `ABM-INV-${lineName
        .trim()
        .replace(/[^A-Za-z0-9]+/g, '-')
        .slice(0, 10)
        .toUpperCase()}`;

    const entry: PurchaseInvoiceLineItem = {
      id: `LINE-${seq}`,
      sku: cleanSku,
      name: lineName.trim(),
      department: lineDepartment,
      location: targetInvLoc,
      quantity: cleanQty,
      unitPriceNGN: cleanPrice,
      unitLabel: lineUnitLabel.trim() || 'units',
    };

    setDraftInvoiceItems((prev) => [...prev, entry]);
    setSelectedInvoiceCatalogItemId('');
    setLineSku('');
    setLineName('');
    setPurchaseNotice(
      `Added ${cleanQty} ${entry.unitLabel} of ${entry.name} to draft invoice.`
    );
  };

  const handleRemoveDraftInvoiceItem = (lineId: string) => {
    setDraftInvoiceItems((prev) => prev.filter((item) => item.id !== lineId));
  };

  const handleCreatePurchaseInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    setPurchaseNotice(null);

    const seq = nextSeq();
    const targetInvLoc: LocationName = hasAllLocationAccess
      ? pinvLocation
      : assignedBranch ?? 'Abuja';
    const itemsToSave: PurchaseInvoiceLineItem[] =
      draftInvoiceItems.length > 0
        ? draftInvoiceItems.map((it) => ({ ...it, location: targetInvLoc }))
        : lineName.trim() && Number(lineQty) > 0
        ? [
            {
              id: `LINE-${seq}`,
              sku:
                lineSku.trim().toUpperCase() ||
                `ABM-INV-${lineName
                  .trim()
                  .replace(/[^A-Za-z0-9]+/g, '-')
                  .slice(0, 10)
                  .toUpperCase()}`,
              name: lineName.trim(),
              department: lineDepartment,
              location: targetInvLoc,
              quantity: Math.max(1, Math.round(Number(lineQty))),
              unitPriceNGN: Math.max(
                0,
                Math.round(Number(lineUnitPriceNGN) || 0)
              ),
              unitLabel: lineUnitLabel.trim() || 'units',
            },
          ]
        : [];

    if (itemsToSave.length === 0) {
      setPurchaseNotice(
        'Select or enter at least one item in the invoice before saving.'
      );
      return;
    }

    const totalNGN = itemsToSave.reduce(
      (sum, it) => sum + it.quantity * it.unitPriceNGN,
      0
    );

    const supplier =
      suppliers.find((s) => s.id === invSupplierId) ?? suppliers[0];
    const invoiceNumber =
      invNumber.trim().toUpperCase() || `INV-ABM-${4000 + seq}`;

    const nextInv: PurchaseInvoiceRecord = {
      id: `PINV-${seq}`,
      invoiceNumber,
      poNumber: invPoNumber.trim().toUpperCase() || '',
      supplierId: supplier?.id ?? '',
      supplierName: supplier?.name ?? '',
      location: targetInvLoc,
      items: itemsToSave,
      amountNGN: totalNGN,
      paidAmountNGN: 0,
      creditAppliedNGN: 0,
      dueDate: invDueDate || '2026-12-28',
      status: 'UNPAID',
      stockAddedAtSave: true,
      createdAt: '2026-12-15T16:20:00.000Z',
    };

    for (const line of itemsToSave) {
      const existingMatch = inventoryItems.find(
        (inv) =>
          inv.sku.toUpperCase() === line.sku.toUpperCase() &&
          inv.location === line.location
      );
      await raiseInventoryStockFromSupplierInvoice({
        sku: line.sku,
        name: line.name,
        department: line.department,
        location: line.location,
        addedQty: line.quantity,
        unitLabel: line.unitLabel,
        existingItem: existingMatch,
      });
    }

    setPurchaseInvoices((prev) => [nextInv, ...prev]);
    setPayInvoiceNumber(invoiceNumber);
    setPayAmountNGN(String(totalNGN));
    setDraftInvoiceItems([]);
    setSelectedInvoiceCatalogItemId('');
    setLineSku('');
    setLineName('');
    setInvNumber('');
    await persistPurchaseMutation('invoice', nextInv, 'POST');
    await loadStaffInventoryAndLogs();
    setPurchaseNotice(
      `Saved supplier invoice ${invoiceNumber} (${formatMoneyFromNGN(
        totalNGN,
        currency
      )}) and raised Inventory stock for ${itemsToSave.length} item(s). Record full or partial payment in 5. Payments.`
    );
  };

  const handleRecordSupplierExpensePayment = async (
    inv: PurchaseInvoiceRecord
  ) => {
    setPurchaseNotice(null);
    const { paidNGN, balanceNGN } = getInvoicePaidAndBalance(inv);
    if (inv.status === 'PAID' || balanceNGN <= 0) {
      setPurchaseNotice(
        `Invoice ${inv.invoiceNumber} is already fully settled (${
          inv.expenseRecordedRef || 'PAID'
        }).`
      );
      return;
    }

    const seq = nextSeq();
    const paymentRef = `EXP-SUP-${seq}`;
    const nextPay: SupplierPaymentRecord = {
      id: `SPAY-${seq}`,
      paymentRef,
      invoiceNumber: inv.invoiceNumber,
      supplierId: inv.supplierId,
      supplierName: inv.supplierName,
      method: 'Bank Transfer',
      amountNGN: balanceNGN,
      paidAt: '2026-12-15T16:20:00.000Z',
    };

    const nextPaidTotal = paidNGN + balanceNGN;
    const updatedInvoice: PurchaseInvoiceRecord = {
      ...inv,
      paidAmountNGN: nextPaidTotal,
      status: 'PAID',
      expenseRecordedRef: paymentRef,
    };

    setSupplierPayments((prev) => [nextPay, ...prev]);
    setPurchaseInvoices((prev) =>
      prev.map((row) => (row.id === inv.id ? updatedInvoice : row))
    );
    await persistPurchaseMutation('payment', nextPay, 'POST');
    await persistPurchaseMutation('invoice', updatedInvoice, 'PATCH');
    setPurchaseNotice(
      `Settled remaining balance ${formatMoneyFromNGN(
        balanceNGN,
        currency
      )} on ${inv.invoiceNumber} (${paymentRef} -> PAID). Inventory stock remains untouched.`
    );
  };

  const handleRecordSupplierPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setPurchaseNotice(null);
    const amount = Math.round(Number(payAmountNGN));
    if (!Number.isFinite(amount) || amount <= 0) {
      setPurchaseNotice('Enter a valid positive NGN expense payment amount.');
      return;
    }

    const cleanInvoice = payInvoiceNumber.trim().toUpperCase();
    const matchedInvoice = cleanInvoice
      ? purchaseInvoices.find(
          (inv) => inv.invoiceNumber.trim().toUpperCase() === cleanInvoice
        )
      : undefined;

    if (matchedInvoice) {
      const { paidNGN, balanceNGN } = getInvoicePaidAndBalance(matchedInvoice);
      if (balanceNGN <= 0 || matchedInvoice.status === 'PAID') {
        setPurchaseNotice(
          `Invoice ${matchedInvoice.invoiceNumber} is already PAID — no balance remaining.`
        );
        return;
      }
      if (amount > balanceNGN) {
        setPurchaseNotice(
          `Payment (${formatMoneyFromNGN(
            amount,
            currency
          )}) exceeds remaining balance (${formatMoneyFromNGN(
            balanceNGN,
            currency
          )}) for ${matchedInvoice.invoiceNumber}.`
        );
        return;
      }

      const seq = nextSeq();
      const supplier =
        suppliers.find((s) => s.id === (paySupplierId || matchedInvoice.supplierId)) ??
        suppliers[0];
      const paymentRef = `EXP-SUP-${seq}`;
      const nextPay: SupplierPaymentRecord = {
        id: `SPAY-${seq}`,
        paymentRef,
        invoiceNumber: matchedInvoice.invoiceNumber,
        supplierId: supplier?.id ?? matchedInvoice.supplierId,
        supplierName: supplier?.name ?? matchedInvoice.supplierName,
        method: payMethod,
        amountNGN: amount,
        paidAt: '2026-12-15T16:20:00.000Z',
      };

      const nextPaidTotal = paidNGN + amount;
      const nextRemaining = Math.max(
        0,
        matchedInvoice.amountNGN -
          nextPaidTotal -
          (matchedInvoice.creditAppliedNGN ?? 0)
      );
      const nextStatus: PurchaseInvoiceRecord['status'] =
        nextRemaining === 0 ? 'PAID' : 'PARTIAL';

      const updatedInvoice: PurchaseInvoiceRecord = {
        ...matchedInvoice,
        paidAmountNGN: nextPaidTotal,
        status: nextStatus,
        expenseRecordedRef:
          nextStatus === 'PAID'
            ? paymentRef
            : matchedInvoice.expenseRecordedRef,
      };

      setSupplierPayments((prev) => [nextPay, ...prev]);
      setPurchaseInvoices((prev) =>
        prev.map((inv) => (inv.id === matchedInvoice.id ? updatedInvoice : inv))
      );
      setPayAmountNGN(String(nextRemaining));
      await persistPurchaseMutation('payment', nextPay, 'POST');
      await persistPurchaseMutation('invoice', updatedInvoice, 'PATCH');
      setPurchaseNotice(
        `Recorded ${formatMoneyFromNGN(
          amount,
          currency
        )} (${paymentRef}) on ${
          matchedInvoice.invoiceNumber
        } — status is now ${nextStatus} (${formatMoneyFromNGN(
          nextRemaining,
          currency
        )} remaining).`
      );
      return;
    }

    const seq = nextSeq();
    const supplier =
      suppliers.find((s) => s.id === paySupplierId) ?? suppliers[0];
    const paymentRef = `EXP-SUP-${seq}`;
    const nextPay: SupplierPaymentRecord = {
      id: `SPAY-${seq}`,
      paymentRef,
      invoiceNumber: cleanInvoice,
      supplierId: supplier?.id ?? '',
      supplierName: supplier?.name ?? '',
      method: payMethod,
      amountNGN: amount,
      paidAt: '2026-12-15T16:20:00.000Z',
    };
    setSupplierPayments((prev) => [nextPay, ...prev]);
    await persistPurchaseMutation('payment', nextPay, 'POST');
    setPurchaseNotice(
      `Recorded supplier invoice expense payment ${paymentRef} (${formatMoneyFromNGN(
        amount,
        currency
      )}). Inventory stock was not deducted.`
    );
  };

  const handleCreatePurchaseReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    setPurchaseNotice(null);
    const refund = Number(retRefundNGN);
    if (!retItemsSummary.trim() || !Number.isFinite(refund) || refund < 0) {
      setPurchaseNotice('Enter returned items and a valid refund amount.');
      return;
    }
    const seq = nextSeq();
    const supplier =
      suppliers.find((s) => s.id === retSupplierId) ?? suppliers[0];
    const returnNumber = `RET-2026-${seq}`;
    const cleanSummary = retItemsSummary.trim();
    const targetRetLoc: LocationName = hasAllLocationAccess
      ? retLocation
      : assignedBranch ?? 'Abuja';
    const nextRet: PurchaseReturnRecord = {
      id: `PRET-${seq}`,
      returnNumber,
      poNumber: retPoNumber.trim().toUpperCase() || '',
      supplierId: supplier?.id ?? '',
      supplierName: supplier?.name ?? '',
      location: targetRetLoc,
      itemsSummary: cleanSummary,
      refundAmountNGN: Math.round(refund),
      reason: retReason.trim() || 'Return adjustment',
      stockAdjusted: retAdjustStock,
      createdAt: '2026-12-15T16:20:00.000Z',
    };

    let stockNote = '';
    if (retAdjustStock) {
      const adjusted = await adjustInventoryForPurchaseReturn(
        targetRetLoc,
        cleanSummary
      );
      if (adjusted.length > 0) {
        stockNote = ` Stock adjusted: ${adjusted.join(', ')}.`;
      }
    }

    setPurchaseReturns((prev) => [nextRet, ...prev]);
    setCnReturnNumber(returnNumber);
    setCnAmountNGN(String(Math.round(refund)));
    setRetItemsSummary('');
    setRetReason('');
    await persistPurchaseMutation('return', nextRet, 'POST');
    await loadStaffInventoryAndLogs();
    setPurchaseNotice(`Logged purchase return ${returnNumber}.${stockNote}`);
  };

  const handleCreateCreditNote = async (e: React.FormEvent) => {
    e.preventDefault();
    setPurchaseNotice(null);
    const amount = Number(cnAmountNGN);
    if (!Number.isFinite(amount) || amount <= 0) {
      setPurchaseNotice('Enter a valid positive NGN credit note amount.');
      return;
    }
    const seq = nextSeq();
    const supplier =
      suppliers.find((s) => s.id === cnSupplierId) ?? suppliers[0];
    const creditNoteNumber = `CN-2026-${seq}`;
    const nextCn: SupplierCreditNoteRecord = {
      id: `SCN-${seq}`,
      creditNoteNumber,
      returnNumber: cnReturnNumber.trim().toUpperCase() || '',
      supplierId: supplier?.id ?? '',
      supplierName: supplier?.name ?? '',
      amountNGN: Math.round(amount),
      status: 'OPEN',
      createdAt: '2026-12-15T16:20:00.000Z',
    };
    setCreditNotes((prev) => [nextCn, ...prev]);
    await persistPurchaseMutation('credit-note', nextCn, 'POST');
    setPurchaseNotice(`Issued supplier credit note ${creditNoteNumber}.`);
  };

  const handleToggleCreditNoteStatus = async (id: string) => {
    const target = creditNotes.find((cn) => cn.id === id);
    if (!target) return;
    const nextStatus = target.status === 'OPEN' ? 'APPLIED' : 'OPEN';
    const updatedCn: SupplierCreditNoteRecord = {
      ...target,
      status: nextStatus,
    };

    setCreditNotes((prev) =>
      prev.map((cn) => (cn.id === id ? updatedCn : cn))
    );
    await persistPurchaseMutation('credit-note', updatedCn, 'PATCH');

    if (nextStatus === 'APPLIED') {
      const offsetSummary = await applyCreditNoteToSupplierInvoices(updatedCn);
      setPurchaseNotice(
        offsetSummary
          ? `Applied ${updatedCn.creditNoteNumber} against ${offsetSummary}.`
          : `Marked ${updatedCn.creditNoteNumber} as APPLIED.`
      );
    } else {
      setPurchaseNotice(`Reopened ${updatedCn.creditNoteNumber}.`);
    }
  };

  const filteredInternalMessages = useMemo(() => {
    return internalMessages.filter((m) => {
      if (
        effectiveLocationFilter !== 'All' &&
        m.location !== 'ALL' &&
        m.location !== effectiveLocationFilter
      ) {
        return false;
      }
      if (chatUserFilter && chatUserFilter !== 'all') {
        const target = chatUserFilter.toLowerCase();
        const matchesSender = m.senderEmail.toLowerCase() === target;
        const matchesRecipient =
          m.recipientEmail.toLowerCase() === target ||
          m.recipientEmail.toUpperCase() === 'ALL_STAFF';
        if (!matchesSender && !matchesRecipient) return false;
      }
      if (searchTerm.trim()) {
        const q = searchTerm.trim().toLowerCase();
        const hay =
          `${m.senderName} ${m.senderEmail} ${m.recipientEmail} ${m.subject} ${m.body}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [internalMessages, effectiveLocationFilter, chatUserFilter, searchTerm]);

  const filteredSuppliers = useMemo(() => {
    return suppliers.filter((s) => {
      if (
        effectiveLocationFilter !== 'All' &&
        s.location !== 'ALL' &&
        s.location !== effectiveLocationFilter
      ) {
        return false;
      }
      if (searchTerm.trim()) {
        const q = searchTerm.trim().toLowerCase();
        const hay =
          `${s.code} ${s.name} ${s.contactPerson} ${s.email} ${s.category} ${s.location}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [suppliers, effectiveLocationFilter, searchTerm]);

  const filteredPurchaseOrders = useMemo(() => {
    return purchaseOrders.filter((po) => {
      if (
        effectiveLocationFilter !== 'All' &&
        po.location !== effectiveLocationFilter
      ) {
        return false;
      }
      if (searchTerm.trim()) {
        const q = searchTerm.trim().toLowerCase();
        const hay =
          `${po.poNumber} ${po.supplierName} ${po.location} ${po.itemsSummary} ${po.status}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [purchaseOrders, effectiveLocationFilter, searchTerm]);

  const filteredPurchaseInvoices = useMemo(() => {
    return purchaseInvoices.filter((inv) => {
      if (
        effectiveLocationFilter !== 'All' &&
        inv.location !== effectiveLocationFilter
      ) {
        return false;
      }
      if (searchTerm.trim()) {
        const q = searchTerm.trim().toLowerCase();
        const hay =
          `${inv.invoiceNumber} ${inv.poNumber} ${inv.supplierName} ${inv.location} ${inv.status}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [purchaseInvoices, effectiveLocationFilter, searchTerm]);

  const filteredSupplierPayments = useMemo(() => {
    const allowedInvoiceNumbers =
      effectiveLocationFilter === 'All'
        ? null
        : new Set(
            purchaseInvoices
              .filter((inv) => inv.location === effectiveLocationFilter)
              .map((inv) => inv.invoiceNumber.trim().toUpperCase())
          );

    return supplierPayments.filter((p) => {
      if (
        allowedInvoiceNumbers &&
        !allowedInvoiceNumbers.has(p.invoiceNumber.trim().toUpperCase())
      ) {
        return false;
      }
      if (searchTerm.trim()) {
        const q = searchTerm.trim().toLowerCase();
        const hay =
          `${p.paymentRef} ${p.invoiceNumber} ${p.supplierName} ${p.method}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    supplierPayments,
    purchaseInvoices,
    effectiveLocationFilter,
    searchTerm,
  ]);

  const totalExpensePaidNGN = useMemo(() => {
    return filteredSupplierPayments.reduce((sum, p) => sum + p.amountNGN, 0);
  }, [filteredSupplierPayments]);

  const filteredPurchaseReturns = useMemo(() => {
    return purchaseReturns.filter((r) => {
      if (
        effectiveLocationFilter !== 'All' &&
        r.location !== effectiveLocationFilter
      ) {
        return false;
      }
      if (searchTerm.trim()) {
        const q = searchTerm.trim().toLowerCase();
        const hay =
          `${r.returnNumber} ${r.poNumber} ${r.supplierName} ${r.location} ${r.itemsSummary} ${r.reason}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [purchaseReturns, effectiveLocationFilter, searchTerm]);

  const filteredCreditNotes = useMemo(() => {
    return creditNotes.filter((cn) => {
      if (searchTerm.trim()) {
        const q = searchTerm.trim().toLowerCase();
        const hay =
          `${cn.creditNoteNumber} ${cn.returnNumber} ${cn.supplierName} ${cn.status}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [creditNotes, searchTerm]);

  const filteredBookings = useMemo(() => {
    return bookings.filter((item) => {
      if (gatewayFilter !== 'All' && item.gateway !== gatewayFilter) {
        return false;
      }
      if (
        effectiveLocationFilter !== 'All' &&
        item.unit.location !== effectiveLocationFilter
      ) {
        return false;
      }
      if (
        bookingStatusFilter !== 'All' &&
        (item.status as ReservationLifecycleStatus) !== bookingStatusFilter
      ) {
        return false;
      }
      if (searchTerm.trim()) {
        const q = searchTerm.trim().toLowerCase();
        const haystack =
          `${item.bookingReference} ${item.paymentReference} ${item.guest.fullName} ${item.guest.email} ${item.unit.name} ${item.unit.unitCode} ${item.unit.location} ${item.status}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [
    bookings,
    gatewayFilter,
    effectiveLocationFilter,
    bookingStatusFilter,
    searchTerm,
  ]);

  const filteredServiceRequests = useMemo(() => {
    return serviceRequests.filter((req) => {
      if (
        effectiveLocationFilter !== 'All' &&
        req.location !== effectiveLocationFilter
      ) {
        return false;
      }
      if (departmentFilter !== 'All' && req.department !== departmentFilter) {
        return false;
      }
      if (searchTerm.trim()) {
        const q = searchTerm.trim().toLowerCase();
        const haystack =
          `${req.requestId} ${req.location} ${req.roomOrApartment} ${req.guestName} ${req.department} ${req.itemsSummary}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [serviceRequests, effectiveLocationFilter, departmentFilter, searchTerm]);

  const filteredInventory = useMemo(() => {
    return inventoryItems.filter((item) => {
      if (
        effectiveLocationFilter !== 'All' &&
        item.location !== effectiveLocationFilter
      ) {
        return false;
      }
      return true;
    });
  }, [inventoryItems, effectiveLocationFilter]);

  const filteredUnits = useMemo(() => {
    return units.filter((u) => {
      if (
        effectiveLocationFilter !== 'All' &&
        u.location !== effectiveLocationFilter
      ) {
        return false;
      }
      return true;
    });
  }, [units, effectiveLocationFilter]);

  const effectiveScheduleUnitId = useMemo(() => {
    if (
      scheduleUnitId &&
      filteredUnits.some((u) => u.id === scheduleUnitId)
    ) {
      return scheduleUnitId;
    }
    return filteredUnits[0]?.id ?? '';
  }, [scheduleUnitId, filteredUnits]);

  const getEffectiveNightlyRateNGN = useCallback(
    (unit: PropertyUnit, targetDate: string) => {
      const matchingRule = rateSchedules.find((rule) => {
        const sameUnit =
          rule.unitId === unit.id ||
          (rule.unitCode.toUpperCase() === unit.unitCode.toUpperCase() &&
            rule.location === unit.location);
        if (!sameUnit) return false;
        const start = rule.startDate;
        const end = rule.endDate || rule.startDate;
        return targetDate >= start && targetDate <= end;
      });

      return {
        rateNGN: matchingRule ? matchingRule.scheduledRateNGN : unit.nightlyRateNGN,
        activeRule: matchingRule ?? null,
      };
    },
    [rateSchedules]
  );

  const handleSaveRateSchedule = (e: React.FormEvent) => {
    e.preventDefault();
    setScheduleNotice(null);

    if (!canEditRoomOrUnitPrice) {
      setScheduleNotice(
        'Permission required: Ask Super Admin to grant EDIT_ROOM_PRICE or EDIT_UNIT_PRICE.'
      );
      return;
    }

    const targetUnit =
      units.find((u) => u.id === effectiveScheduleUnitId) ??
      filteredUnits[0];
    const parsedRate = Number(scheduleRateNGN);

    if (
      !targetUnit ||
      !scheduleStartDate ||
      !Number.isFinite(parsedRate) ||
      parsedRate <= 0
    ) {
      setScheduleNotice(
        'Select a room, start date, and a valid positive NGN rate.'
      );
      return;
    }

    const normalizedEnd =
      scheduleEndDate && scheduleEndDate >= scheduleStartDate
        ? scheduleEndDate
        : scheduleStartDate;

    const seq = nextSeq();
    const newRule: ScheduledRoomRateRule = {
      id: `SCH-${seq}`,
      unitId: targetUnit.id,
      unitCode: targetUnit.unitCode,
      unitName: targetUnit.name,
      location: targetUnit.location,
      startDate: scheduleStartDate,
      endDate: normalizedEnd,
      scheduledRateNGN: Math.round(parsedRate),
      label: scheduleLabel.trim() || 'Scheduled Rate',
    };

    setRateSchedules((prev) => {
      const next = [newRule, ...prev];
      writeStoredRateSchedules(next);
      return next;
    });

    setScheduleNotice(
      `Scheduled ${targetUnit.name} (${targetUnit.unitCode}) at NGN ${Math.round(
        parsedRate
      ).toLocaleString()}/night from ${scheduleStartDate} to ${normalizedEnd}.`
    );
  };

  const handleRemoveRateSchedule = (ruleId: string) => {
    setRateSchedules((prev) => {
      const next = prev.filter((r) => r.id !== ruleId);
      writeStoredRateSchedules(next);
      return next;
    });
    setScheduleNotice(
      'Removed scheduled rate rule; room rate reverts to standard.'
    );
  };

  const handleRemoveExistingRoom = async (unit: PropertyUnit) => {
    setUnitStatusMsg(null);
    if (!canEditRoomOrUnitPrice) {
      setUnitStatusMsg(
        'Permission required: Ask Super Admin to grant EDIT_ROOM_PRICE or EDIT_UNIT_PRICE to remove rooms.'
      );
      return;
    }

    try {
      await fetch(`/api/properties?id=${encodeURIComponent(unit.id)}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: unit.id,
          unitCode: unit.unitCode,
          location: unit.location,
          actorEmail: activeStaff?.email,
          actorRole: activeStaff?.role,
        }),
      });
    } catch {
      // Proceed with local state cleanup
    }

    setUnits((prev) => prev.filter((u) => u.id !== unit.id));
    setRateSchedules((prev) => {
      const next = prev.filter((r) => r.unitId !== unit.id);
      writeStoredRateSchedules(next);
      return next;
    });
    setUnitStatusMsg(
      `Removed ${unit.name} (${unit.unitCode}) from ${unit.location}.`
    );
  };

  const totalRevenueNGN = useMemo(() => {
    return filteredBookings
      .filter(
        (b) =>
          b.status === 'CONFIRMED' ||
          (b.status as ReservationLifecycleStatus) === 'CHECKED_IN' ||
          b.status === 'COMPLETED'
      )
      .reduce((sum, b) => sum + b.quote.totalAmountNGN, 0);
  }, [filteredBookings]);

  const netOperatingNGN = useMemo(() => {
    return totalRevenueNGN - totalExpensePaidNGN;
  }, [totalRevenueNGN, totalExpensePaidNGN]);

  const totalNights = useMemo(() => {
    return filteredBookings.reduce((sum, b) => sum + b.quote.nights, 0);
  }, [filteredBookings]);

  const handleServiceStatusChange = async (
    requestId: string,
    nextStatus: 'RECEIVED' | 'PREPARING' | 'DELIVERED'
  ) => {
    setServiceStatusMsg(null);
    if (trafficMode === 'HOLD') {
      setServiceStatusMsg('Traffic Control is set to HOLD: dispatch paused.');
      return;
    }

    const targetRequest = serviceRequests.find(
      (r) => r.requestId === requestId
    );

    try {
      const res = await fetch('/api/service-requests', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requestId,
          status: nextStatus,
          actorEmail: activeStaff?.email,
          actorRole: activeStaff?.role,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setServiceStatusMsg(
          data.error || 'Could not update service request status.'
        );
        await loadStaffInventoryAndLogs();
        return;
      }

      setServiceRequests((prev) =>
        prev.map((r) =>
          r.requestId === requestId ? { ...r, status: nextStatus } : r
        )
      );

      let stockNote = '';
      if (nextStatus === 'DELIVERED' && targetRequest) {
        const adjusted = await consumeInventoryForDeliveredService(
          targetRequest
        );
        if (adjusted.length > 0) {
          stockNote = ` Stock adjusted: ${adjusted.join(', ')}.`;
        }
      }

      setServiceStatusMsg(
        `Updated ${requestId} to ${nextStatus}.${stockNote}`
      );
      await loadStaffInventoryAndLogs();
    } catch {
      setServiceStatusMsg('Network error updating service request.');
    }
  };

  const handleAddOrUpdateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    setUnitStatusMsg(null);

    if (!canEditRoomOrUnitPrice) {
      setUnitStatusMsg(
        'Permission required: Ask Super Admin to grant EDIT_ROOM_PRICE or EDIT_UNIT_PRICE.'
      );
      return;
    }

    const rawRate = Number(newNightlyRateNGN);
    if (!newRoomName.trim() || !newUnitCode.trim() || !rawRate || rawRate <= 0) {
      setUnitStatusMsg(
        'Enter room/unit name, unit code, and valid NGN rate.'
      );
      return;
    }

    const discountPct = canEditDiscount
      ? Math.min(100, Math.max(0, Number(discountPercent) || 0))
      : 0;
    const effectiveRateNGN = Math.max(
      1,
      Math.round(rawRate * (1 - discountPct / 100))
    );
    const targetRoomLoc: LocationName = hasAllLocationAccess
      ? newLocation
      : assignedBranch ?? 'Abuja';

    try {
      const res = await fetch('/api/properties', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          location: targetRoomLoc,
          apartmentName:
            newApartmentName.trim() || `Abmato ${targetRoomLoc}`,
          name: newRoomName.trim(),
          unitCode: newUnitCode.trim().toUpperCase(),
          category: newCategory,
          nightlyRateNGN: effectiveRateNGN,
          actorEmail: activeStaff?.email,
          actorRole: activeStaff?.role,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setUnitStatusMsg(data.error || 'Could not save room/unit.');
        await loadStaffInventoryAndLogs();
        return;
      }
      await loadUnits();
      await loadStaffInventoryAndLogs();
      setNewRoomName('');
      setNewUnitCode('');
      setDiscountPercent('0');
      setUnitStatusMsg(
        discountPct > 0
          ? `Saved at NGN ${effectiveRateNGN.toLocaleString()} after ${discountPct}% discount.`
          : data.message || 'Saved room/unit to catalog.'
      );
    } catch {
      setUnitStatusMsg('Network error saving room/unit.');
    }
  };

  const handleSaveFxRates = async (e: React.FormEvent) => {
    e.preventDefault();
    setFxMessage(null);

    const usdRate = Number(ngnPerUsd);
    const eurRate = Number(ngnPerEur);
    const gbpRate = Number(ngnPerGbp);

    if (
      !Number.isFinite(usdRate) ||
      usdRate <= 0 ||
      !Number.isFinite(eurRate) ||
      eurRate <= 0 ||
      !Number.isFinite(gbpRate) ||
      gbpRate <= 0
    ) {
      setFxMessage('Enter valid positive NGN rates for USD, EUR, and GBP.');
      return;
    }

    try {
      const res = await fetch('/api/currencies', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ngnPerUsd: usdRate,
          ngnPerEur: eurRate,
          ngnPerGbp: gbpRate,
          actorEmail: activeStaff?.email,
          actorRole: activeStaff?.role,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFxMessage(data.error || 'Could not update exchange rates.');
        await loadStaffInventoryAndLogs();
        return;
      }
      await loadStaffInventoryAndLogs();
      setFxMessage(
        `Saved rates: NGN ${usdRate.toLocaleString()}/USD • NGN ${eurRate.toLocaleString()}/EUR • NGN ${gbpRate.toLocaleString()}/GBP`
      );
    } catch {
      setFxMessage('Network error updating exchange rates.');
    }
  };

  const downloadCsv = (
    filename: string,
    headers: string[],
    rows: string[][]
  ) => {
    const escapeCell = (val: string) =>
      `"${String(val ?? '').replace(/"/g, '""')}"`;
    const csvContent = [
      headers.map(escapeCell).join(','),
      ...rows.map((r) => r.map(escapeCell).join(',')),
    ].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleExportBookingsCsv = () => {
    downloadCsv(
      `abmato-reservations.csv`,
      [
        'Booking Ref',
        'Location',
        'Unit Code',
        'Room / Apartment',
        'Guest Name',
        'Guest Email',
        'Check-In',
        'Check-Out',
        'Nights',
        'Gateway',
        'Amount (NGN)',
        'Status',
      ],
      filteredBookings.map((b) => [
        b.bookingReference,
        b.unit.location,
        b.unit.unitCode,
        b.unit.name,
        b.guest.fullName,
        b.guest.email,
        b.quote.checkIn,
        b.quote.checkOut,
        String(b.quote.nights),
        b.gateway,
        String(b.quote.totalAmountNGN),
        b.status,
      ])
    );
  };

  const handleExportInventoryAndAuditCsv = () => {
    downloadCsv(
      `abmato-inventory.csv`,
      [
        'SKU',
        'Item Name',
        'Department',
        'Location',
        'Quantity',
        'Sales Price (NGN)',
        'Reorder Level',
        'Unit',
      ],
      filteredInventory.map((i) => [
        i.sku,
        i.name,
        i.department,
        i.location,
        String(i.quantity),
        String(i.salesPriceNGN ?? 0),
        String(i.reorderLevel),
        i.unitLabel,
      ])
    );

    downloadCsv(
      `abmato-audit-logs.csv`,
      [
        'Timestamp',
        'Actor Email',
        'Role',
        'Action',
        'Entity Type',
        'Entity ID',
        'Details',
      ],
      filteredAuditLogs.map((l) => [
        l.createdAt,
        l.actorEmail,
        l.actorRole,
        l.action,
        l.entityType,
        l.entityId,
        l.details,
      ])
    );
  };

  const sidebarPages = useMemo<
    Array<{
      id: AdminPageId;
      title: string;
      subtitle: string;
      badge?: string;
    }>
  >(() => {
    const badgeMap: Record<AdminPageId, string | undefined> = {
      rooms: `${filteredUnits.length} Units`,
      fx: currency,
      audit: `${filteredAuditLogs.length}`,
      inventory: `${filteredInventory.length} Items`,
      bookings: `${filteredBookings.length}`,
      'payment-log': `${filteredPaymentLogs.length}`,
      service: `${filteredServiceRequests.length}`,
      'menu-chart': `${menuChartItems.length} Menus`,
      purchase: `${filteredPurchaseOrders.length} POs`,
      staff: `${staffUsers.length}`,
      messages: `${filteredInternalMessages.length}`,
      permissions: 'RBAC',
    };

    return ADMIN_PAGE_DEFINITIONS.filter((page) => isPagePermitted(page.id)).map(
      (page) => ({
        id: page.id,
        title: page.title,
        subtitle: page.subtitle,
        badge: badgeMap[page.id],
      })
    );
  }, [
    isPagePermitted,
    filteredUnits.length,
    currency,
    filteredAuditLogs.length,
    filteredInventory.length,
    filteredBookings.length,
    filteredPaymentLogs.length,
    filteredServiceRequests.length,
    menuChartItems.length,
    filteredPurchaseOrders.length,
    staffUsers.length,
    filteredInternalMessages.length,
  ]);

  const effectivePage: AdminPageId = useMemo(() => {
    if (isPagePermitted(activePage)) return activePage;
    return sidebarPages[0]?.id ?? 'rooms';
  }, [activePage, isPagePermitted, sidebarPages]);

  const currentPageMeta = useMemo(() => {
    return (
      ADMIN_PAGE_DEFINITIONS.find((p) => p.id === effectivePage) ??
      ADMIN_PAGE_DEFINITIONS[0]
    );
  }, [effectivePage]);

  const purchaseSubTabs = useMemo<
    Array<{ id: PurchaseSubTabId; label: string; count?: number }>
  >(
    () => [
      { id: 'supplier', label: '1. Supplier' },
      { id: 'suppliers', label: '2. Suppliers', count: filteredSuppliers.length },
      {
        id: 'purchase-orders',
        label: '3. Purchase Orders',
        count: filteredPurchaseOrders.length,
      },
      {
        id: 'invoices',
        label: '4. Invoices',
        count: filteredPurchaseInvoices.length,
      },
      {
        id: 'payments',
        label: '5. Payments',
        count: filteredSupplierPayments.length,
      },
      {
        id: 'returns',
        label: '6. Returns',
        count: filteredPurchaseReturns.length,
      },
      {
        id: 'credit-notes',
        label: '7. Credit Notes',
        count: filteredCreditNotes.length,
      },
    ],
    [
      filteredSuppliers.length,
      filteredPurchaseOrders.length,
      filteredPurchaseInvoices.length,
      filteredSupplierPayments.length,
      filteredPurchaseReturns.length,
      filteredCreditNotes.length,
    ]
  );

  if (!sessionChecked) {
    return (
      <div className="min-h-screen bg-[#f9f8f6] text-stone-900 flex flex-col">
        <Navbar
          currency={currency}
          onCurrencyChange={setCurrency}
          bookingCount={0}
          onOpenBookingsModal={() => {}}
        />
        <main className="flex-1 flex items-center justify-center p-6">
          <p className="text-sm text-stone-500">Verifying staff session...</p>
        </main>
      </div>
    );
  }

  if (!activeStaff) {
    return (
      <div className="min-h-screen bg-[#f9f8f6] text-stone-900 flex flex-col">
        <Navbar
          currency={currency}
          onCurrencyChange={setCurrency}
          bookingCount={0}
          onOpenBookingsModal={() => {}}
        />

        <main className="flex-1 flex items-center justify-center px-4 py-12">
          <form
            onSubmit={handleStaffLogin}
            className="bg-white border border-stone-200 rounded-xl max-w-md w-full p-7 shadow-lg space-y-4"
          >
            <div>
              <p className="text-xs uppercase tracking-[0.2em] text-[#dfa974] font-bold">
                Abmato Vacation Home &bull; Protected Portal
              </p>
              <h1 className="font-serif text-2xl font-bold text-stone-900 mt-1">
                Staff Sign-In Required
              </h1>
              <p className="text-xs text-stone-500 mt-1">
                Sign in with your assigned Abmato staff account.
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-stone-600 mb-1">
                Staff Email
              </label>
              <input
                type="email"
                value={loginEmail}
                onChange={(e) => setLoginEmail(e.target.value)}
                className="w-full border border-stone-300 rounded px-3 py-2 text-sm focus:outline-none focus:border-[#dfa974]"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-stone-600 mb-1">
                Password
              </label>
              <input
                type="password"
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                className="w-full border border-stone-300 rounded px-3 py-2 text-sm focus:outline-none focus:border-[#dfa974]"
                required
              />
            </div>

            <button
              type="submit"
              disabled={loginSubmitting}
              className="w-full bg-[#19191a] hover:bg-stone-800 disabled:opacity-60 text-white text-xs font-semibold uppercase tracking-wider py-3 rounded transition cursor-pointer"
            >
              {loginSubmitting ? 'Signing In...' : 'Sign In to Admin Portal'}
            </button>

            {loginMessage && (
              <p className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded p-2.5">
                {loginMessage}
              </p>
            )}

            <div className="pt-2 border-t border-stone-100 flex items-center justify-between text-xs">
              <Link
                href="/"
                className="text-stone-600 hover:text-[#dfa974] font-medium"
              >
                &larr; Back to Main Storefront
              </Link>
              <span className="text-stone-400">
                Abuja &bull; Lagos &bull; Ogbomoso
              </span>
            </div>
          </form>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f9f8f6] text-stone-900 flex flex-col">
      <Navbar
        currency={currency}
        onCurrencyChange={setCurrency}
        bookingCount={bookings.length}
        onOpenBookingsModal={() => {
          if (!isPagePermitted('bookings')) return;
          setActivePage('bookings');
          if (filteredBookings.length > 0) {
            setFolioOffset({ x: 0, y: 0 });
            setSelectedBooking(filteredBookings[0]);
          }
        }}
      />

      <div className="max-w-[90rem] mx-auto px-4 sm:px-6 lg:px-8 py-8 w-full flex-1 flex flex-col lg:flex-row gap-6 items-start">
        {/* Sticky Sidebar Navigation Panel */}
        <aside className="w-full lg:w-72 shrink-0 bg-white border border-stone-200 rounded-xl shadow-xs overflow-hidden lg:sticky lg:top-24 lg:max-h-[calc(100vh-7rem)] lg:flex lg:flex-col">
          <div className="bg-[#19191a] text-white px-4 py-3.5 flex items-center justify-between shrink-0">
            <div>
              <p className="text-[10px] uppercase tracking-[0.2em] text-[#dfa974] font-bold">
                Admin Pages
              </p>
              <p className="font-serif text-sm font-bold">
                {hasAllLocationAccess ? 'All Branches' : assignedBranch}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSidebarOpen((prev) => !prev)}
              className="lg:hidden text-xs font-semibold px-2.5 py-1 rounded bg-stone-800 text-stone-200 cursor-pointer"
            >
              {sidebarOpen ? 'Hide' : 'Pages'}
            </button>
          </div>

          {sidebarOpen && (
            <nav
              aria-label="Admin Pages Sidebar"
              className="p-2.5 space-y-1 overflow-y-auto flex-1"
            >
              {sidebarPages.map((page, index) => {
                const isActive = effectivePage === page.id;
                return (
                  <button
                    key={page.id}
                    type="button"
                    onClick={() => setActivePage(page.id)}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg text-left text-xs font-semibold transition cursor-pointer ${
                      isActive
                        ? 'bg-[#19191a] text-white shadow-xs'
                        : 'text-stone-700 hover:bg-amber-50 hover:text-stone-900'
                    }`}
                  >
                    <span className="truncate">
                      <span className="text-[#dfa974] font-mono mr-1.5">
                        {index + 1}.
                      </span>
                      {page.title}
                    </span>
                    {page.badge && (
                      <span
                        className={`text-[10px] font-mono px-2 py-0.5 rounded shrink-0 ${
                          isActive
                            ? 'bg-[#dfa974] text-white'
                            : 'bg-stone-100 text-stone-600'
                        }`}
                      >
                        {page.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          )}
        </aside>

        {/* Dedicated Page Workspace */}
        <main className="flex-1 min-w-0 w-full space-y-6">
          {/* Page Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white border border-stone-200 rounded-xl p-5 shadow-xs">
            <div>
              <p className="text-xs uppercase tracking-[0.2em] text-[#dfa974] font-bold">
                {activeStaff.fullName} ({activeStaff.role}) &bull;{' '}
                {currentPageMeta.title}
              </p>
              <h1 className="font-serif text-2xl sm:text-3xl font-bold text-stone-900 mt-1">
                {currentPageMeta.title}
              </h1>
              <p className="text-xs text-stone-500 mt-1">
                {currentPageMeta.subtitle}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <Link
                href="/"
                className="border border-stone-300 bg-white hover:border-[#dfa974] text-stone-800 text-xs font-semibold uppercase tracking-wider px-3.5 py-2 rounded transition"
              >
                &larr; Storefront
              </Link>
              <button
                type="button"
                onClick={handleStaffLogout}
                className="border border-rose-300 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold uppercase tracking-wider px-3.5 py-2 rounded transition cursor-pointer"
              >
                Sign Out
              </button>
              <button
                type="button"
                onClick={() => {
                  void loadBookings();
                  void loadPaymentLogs();
                  void loadUnits();
                  void loadServiceRequests();
                  void loadMenuChart();
                  void loadInternalMessages();
                  void loadStaffInventoryAndLogs();
                  void loadPurchaseData();
                  void loadPermissionsMatrix();
                  void loadCurrencies();
                }}
                className="bg-[#dfa974] hover:bg-[#c9925c] text-white text-xs font-semibold uppercase tracking-wider px-4 py-2 rounded transition shadow-xs cursor-pointer"
              >
                Refresh
              </button>
            </div>
          </div>

          {/* Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="bg-white border border-stone-200 rounded-xl p-4 shadow-xs">
              <p className="text-xs uppercase font-semibold text-stone-500">
                Matching Reservations
              </p>
              <p className="text-2xl font-bold text-stone-900 mt-1">
                {filteredBookings.length}
              </p>
              <p className="text-xs text-stone-500 mt-1">
                {totalNights} booked night(s)
              </p>
            </div>

            <div className="bg-white border border-stone-200 rounded-xl p-4 shadow-xs">
              <p className="text-xs uppercase font-semibold text-stone-500">
                Confirmed Revenue ({currency})
              </p>
              <p className="text-2xl font-bold text-[#dfa974] mt-1">
                {formatMoneyFromNGN(totalRevenueNGN, currency)}
              </p>
              <p className="text-xs text-stone-500 mt-1">
                Guest reservation ledger
              </p>
            </div>

            <div className="bg-white border border-stone-200 rounded-xl p-4 shadow-xs">
              <p className="text-xs uppercase font-semibold text-stone-500">
                Purchase Expenses ({currency})
              </p>
              <p className="text-2xl font-bold text-rose-700 mt-1">
                {formatMoneyFromNGN(totalExpensePaidNGN, currency)}
              </p>
              <p className="text-xs text-stone-500 mt-1">
                {filteredSupplierPayments.length} supplier payment(s)
              </p>
            </div>

            <div className="bg-white border border-stone-200 rounded-xl p-4 shadow-xs">
              <p className="text-xs uppercase font-semibold text-stone-500">
                Net Operating Snapshot ({currency})
              </p>
              <p
                className={`text-2xl font-bold mt-1 ${
                  netOperatingNGN >= 0 ? 'text-emerald-700' : 'text-rose-700'
                }`}
              >
                {formatMoneyFromNGN(netOperatingNGN, currency)}
              </p>
              <p className="text-xs text-stone-500 mt-1">
                {filteredPaymentLogs.length} payment logs &bull;{' '}
                {filteredAuditLogs.length} audit logs
              </p>
            </div>
          </div>

          {/* Branch Operating Snapshot */}
          <div className="bg-white border border-stone-200 rounded-xl p-4 shadow-xs space-y-3">
            <p className="text-xs uppercase tracking-wider font-bold text-[#dfa974]">
              Branch Operating Snapshot ({currency}) &bull;{' '}
              {hasAllLocationAccess
                ? 'Abuja • Lagos • Ogbomoso'
                : `${assignedBranch} Only`}
            </p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              {branchSnapshots.map((item) => (
                <div
                  key={item.branch}
                  className="border border-stone-200 rounded-lg p-3.5 bg-[#f9f8f6] space-y-1.5"
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="font-serif text-sm font-bold text-stone-900">
                        {item.branch}
                      </span>
                      {item.phone && (
                        <p className="text-[11px] text-stone-500">
                          Tel: {item.phone}
                        </p>
                      )}
                    </div>
                    <span
                      className={`font-bold ${
                        item.netNGN >= 0 ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      Net: {formatMoneyFromNGN(item.netNGN, currency)}
                    </span>
                  </div>
                  <div className="flex justify-between text-stone-600">
                    <span>Confirmed Revenue:</span>
                    <span className="font-semibold text-stone-900">
                      {formatMoneyFromNGN(item.revenueNGN, currency)}
                    </span>
                  </div>
                  <div className="flex justify-between text-stone-600">
                    <span>Purchase Expenses:</span>
                    <span className="font-semibold text-rose-700">
                      {formatMoneyFromNGN(item.expensesNGN, currency)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Search, Location, Gateway & Queue Flow Controls */}
          <div className="bg-white border border-stone-200 rounded-xl p-4 space-y-3 shadow-xs">
            <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search by ref, guest, supplier, location, or room..."
                className="flex-1 border border-stone-300 rounded px-3.5 py-2 text-sm focus:outline-none focus:border-[#dfa974]"
              />

              <div className="flex flex-wrap items-center gap-2">
                {hasAllLocationAccess ? (
                  LOCATION_FILTERS.map((loc) => (
                    <button
                      key={loc}
                      type="button"
                      onClick={() => setLocationFilter(loc)}
                      className={`px-3 py-1.5 rounded-full text-xs font-semibold transition cursor-pointer ${
                        effectiveLocationFilter === loc
                          ? 'bg-[#dfa974] text-white'
                          : 'bg-amber-50 text-stone-800 border border-amber-200 hover:bg-amber-100'
                      }`}
                    >
                      {loc === 'All' ? 'All Locations' : loc}
                    </button>
                  ))
                ) : (
                  <span className="px-3.5 py-1.5 rounded-full text-xs font-bold bg-stone-900 text-white">
                    Branch Scope: {assignedBranch} Only
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {GATEWAY_FILTERS.map((gw) => {
                  const active = gatewayFilter === gw;
                  return (
                    <button
                      key={gw}
                      type="button"
                      onClick={() => setGatewayFilter(gw)}
                      className={`px-3 py-1.5 rounded-full text-xs font-semibold transition cursor-pointer ${
                        active
                          ? 'bg-[#19191a] text-white'
                          : 'bg-stone-100 text-stone-700 hover:bg-stone-200'
                      }`}
                    >
                      {gw}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-stone-100 text-xs">
              <span className="text-stone-600">
                Location: <strong>{effectiveLocationFilter}</strong> &bull;
                Department: <strong>{departmentFilter}</strong> &bull; Dispatch
                Mode: <strong>{trafficMode}</strong>
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'NORMAL', label: 'Normal Flow' },
                    { id: 'HIGH_VOLUME', label: 'High Volume' },
                    { id: 'HOLD', label: 'Hold Dispatch' },
                  ] as const
                ).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => setTrafficMode(mode.id)}
                    className={`px-2.5 py-1 rounded text-xs font-semibold transition cursor-pointer ${
                      trafficMode === mode.id
                        ? mode.id === 'HOLD'
                          ? 'bg-rose-700 text-white'
                          : 'bg-[#19191a] text-white'
                        : 'bg-stone-100 text-stone-700 hover:bg-stone-200'
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Page 1: Location Rooms & Nightly Rates */}
          {effectivePage === 'rooms' && isPagePermitted('rooms') && (
            <section className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <h2 className="font-serif text-xl font-bold text-stone-900">
                  Location Rooms &amp; Nightly Rates ({filteredUnits.length} Units
                  Shown)
                </h2>

                <div className="flex items-center gap-2 text-xs">
                  <label
                    htmlFor="calendar-rate-preview-date"
                    className="font-semibold text-stone-700"
                  >
                    Active / Preview Date:
                  </label>
                  <input
                    id="calendar-rate-preview-date"
                    type="date"
                    value={calendarPreviewDate}
                    onChange={(e) => setCalendarPreviewDate(e.target.value)}
                    className="border border-stone-300 bg-white rounded px-2.5 py-1.5 text-xs font-semibold text-stone-900"
                  />
                </div>
              </div>

              <form
                onSubmit={handleAddOrUpdateRoom}
                className="bg-white border border-stone-200 rounded-xl p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3 items-end"
              >
                <div>
                  <label className="block text-xs font-semibold text-stone-600 mb-1">
                    Location
                  </label>
                  <select
                    value={newLocation}
                    disabled={!hasAllLocationAccess}
                    onChange={(e) => {
                      const loc = e.target.value as LocationName;
                      setNewLocation(loc);
                      setNewApartmentName(`Abmato ${loc}`);
                    }}
                    className="w-full border border-stone-300 disabled:bg-stone-100 rounded px-2.5 py-2 text-sm"
                  >
                    {ABMATO_LOCATIONS.filter((l) =>
                      allowedBranchLocations.includes(l.id)
                    ).map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-stone-600 mb-1">
                    Unit Code
                  </label>
                  <input
                    type="text"
                    value={newUnitCode}
                    onChange={(e) => setNewUnitCode(e.target.value)}
                    className="w-full border border-stone-300 rounded px-2.5 py-2 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-stone-600 mb-1">
                    Room / Unit Name
                  </label>
                  <input
                    type="text"
                    value={newRoomName}
                    onChange={(e) => setNewRoomName(e.target.value)}
                    className="w-full border border-stone-300 rounded px-2.5 py-2 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-stone-600 mb-1">
                    Category
                  </label>
                  <select
                    value={newCategory}
                    onChange={(e) =>
                      setNewCategory(e.target.value as PropertyCategory)
                    }
                    className="w-full border border-stone-300 rounded px-2.5 py-2 text-sm"
                  >
                    <option value="Hotel Suite">Hotel Suite</option>
                    <option value="Penthouse Apartment">
                      Penthouse Apartment
                    </option>
                    <option value="Vacation Villa">Vacation Villa</option>
                    <option value="Beachfront Residence">
                      Beachfront Residence
                    </option>
                    <option value="Event Hall">Event Hall</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-stone-600 mb-1">
                    Standard Night Rate (NGN)
                  </label>
                  <input
                    type="number"
                    value={newNightlyRateNGN}
                    onChange={(e) => setNewNightlyRateNGN(e.target.value)}
                    disabled={!canEditRoomOrUnitPrice}
                    className="w-full border border-stone-300 disabled:bg-stone-100 rounded px-2.5 py-2 text-sm"
                  />
                </div>

                {canEditDiscount && (
                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">
                      Discount (%)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={discountPercent}
                      onChange={(e) => setDiscountPercent(e.target.value)}
                      className="w-full border border-stone-300 rounded px-2.5 py-2 text-sm"
                    />
                  </div>
                )}

                <button
                  type="submit"
                  disabled={!canEditRoomOrUnitPrice}
                  className="bg-[#dfa974] hover:bg-[#c9925c] disabled:bg-stone-300 text-white text-xs font-semibold uppercase tracking-wider px-4 py-2.5 rounded transition cursor-pointer"
                >
                  Save Room / Unit
                </button>

                {unitStatusMsg && (
                  <p className="sm:col-span-2 lg:col-span-7 text-xs font-medium text-stone-700 bg-stone-50 border border-stone-200 rounded p-2">
                    {unitStatusMsg}
                  </p>
                )}
              </form>

              <div className="bg-white border border-stone-200 rounded-xl overflow-hidden shadow-xs">
                <div className="overflow-x-auto max-h-[28rem] overflow-y-auto">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="bg-stone-100 text-stone-700 text-xs uppercase tracking-wider">
                        <th className="py-3 px-4">Location</th>
                        <th className="py-3 px-4">Unit Code</th>
                        <th className="py-3 px-4">Room / Apartment / Hall</th>
                        <th className="py-3 px-4">Standard Rate</th>
                        <th className="py-3 px-4">
                          Effective Rate ({calendarPreviewDate})
                        </th>
                        <th className="py-3 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100">
                      {filteredUnits.map((u) => {
                        const { rateNGN, activeRule } =
                          getEffectiveNightlyRateNGN(u, calendarPreviewDate);
                        return (
                          <tr key={u.id} className="hover:bg-stone-50">
                            <td className="py-2.5 px-4 font-semibold">
                              {u.location}
                            </td>
                            <td className="py-2.5 px-4 font-mono text-xs">
                              {u.unitCode}
                            </td>
                            <td className="py-2.5 px-4">
                              <p className="font-medium text-stone-900">
                                {u.name}
                              </p>
                              <p className="text-xs text-stone-500">
                                {u.category}
                              </p>
                            </td>
                            <td
                              onDoubleClick={() => handleDoubleClickRowPrice(u)}
                              title={
                                canEditRoomOrUnitPrice
                                  ? 'Double-click to load standard rate into editor'
                                  : 'Requires EDIT_ROOM_PRICE or EDIT_UNIT_PRICE permission'
                              }
                              className={`py-2.5 px-4 font-semibold text-stone-700 select-none ${
                                canEditRoomOrUnitPrice
                                  ? 'cursor-pointer hover:bg-amber-50/90 underline decoration-dotted underline-offset-4'
                                  : 'cursor-not-allowed opacity-80'
                              }`}
                            >
                              {formatMoneyFromNGN(u.nightlyRateNGN, currency)}
                            </td>
                            <td className="py-2.5 px-4">
                              <span className="font-bold text-[#dfa974]">
                                {formatMoneyFromNGN(rateNGN, currency)}
                              </span>
                              {activeRule ? (
                                <span className="ml-2 inline-block text-[10px] font-bold px-2 py-0.5 rounded bg-amber-100 text-amber-900">
                                  Scheduled: {activeRule.label || 'Rule'}
                                </span>
                              ) : (
                                <span className="ml-2 inline-block text-[10px] font-medium px-2 py-0.5 rounded bg-stone-100 text-stone-600">
                                  Usual Rate
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-4 text-right whitespace-nowrap space-x-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setScheduleUnitId(u.id);
                                  setScheduleRateNGN(String(u.nightlyRateNGN));
                                }}
                                className="text-xs font-semibold text-stone-800 hover:underline cursor-pointer"
                              >
                                Schedule Date
                              </button>
                              <button
                                type="button"
                                disabled={!canEditRoomOrUnitPrice}
                                onClick={() => void handleRemoveExistingRoom(u)}
                                className="text-xs font-semibold text-rose-600 disabled:text-stone-400 hover:underline cursor-pointer"
                              >
                                Remove
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="bg-white border border-stone-200 rounded-xl p-5 space-y-4 shadow-xs">
                <div>
                  <h3 className="font-serif text-lg font-bold text-stone-900">
                    Automated Night Rate Calendar Schedule
                  </h3>
                  <p className="text-xs text-stone-500">
                    Schedule a different nightly rate ahead of time for a date or
                    date range. On that date, the scheduled rate applies
                    automatically; outside scheduled dates, the usual room rate
                    stays active.
                  </p>
                </div>

                <form
                  onSubmit={handleSaveRateSchedule}
                  className="bg-[#f9f8f6] border border-stone-200 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end"
                >
                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">
                      Room / Unit
                    </label>
                    <select
                      value={effectiveScheduleUnitId}
                      onChange={(e) => setScheduleUnitId(e.target.value)}
                      className="w-full border border-stone-300 bg-white rounded px-2.5 py-2 text-sm"
                    >
                      {filteredUnits.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.location} &bull; {u.unitCode} — {u.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">
                      Start Date
                    </label>
                    <input
                      type="date"
                      value={scheduleStartDate}
                      onChange={(e) => {
                        setScheduleStartDate(e.target.value);
                        if (
                          !scheduleEndDate ||
                          e.target.value > scheduleEndDate
                        ) {
                          setScheduleEndDate(e.target.value);
                        }
                      }}
                      className="w-full border border-stone-300 bg-white rounded px-2.5 py-2 text-sm"
                      required
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">
                      End Date
                    </label>
                    <input
                      type="date"
                      value={scheduleEndDate}
                      min={scheduleStartDate}
                      onChange={(e) => setScheduleEndDate(e.target.value)}
                      className="w-full border border-stone-300 bg-white rounded px-2.5 py-2 text-sm"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">
                      Scheduled Rate (NGN)
                    </label>
                    <input
                      type="number"
                      value={scheduleRateNGN}
                      onChange={(e) => setScheduleRateNGN(e.target.value)}
                      className="w-full border border-stone-300 bg-white rounded px-2.5 py-2 text-sm"
                      required
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">
                      Schedule Label
                    </label>
                    <input
                      type="text"
                      value={scheduleLabel}
                      onChange={(e) => setScheduleLabel(e.target.value)}
                      className="w-full border border-stone-300 bg-white rounded px-2.5 py-2 text-sm"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={!canEditRoomOrUnitPrice}
                    className="bg-[#19191a] hover:bg-stone-800 disabled:bg-stone-300 text-white text-xs font-semibold uppercase tracking-wider px-4 py-2.5 rounded transition cursor-pointer"
                  >
                    Schedule Rate
                  </button>
                </form>

                {scheduleNotice && (
                  <p className="text-xs font-medium text-stone-800 bg-amber-50/70 border border-amber-200 rounded p-2.5">
                    {scheduleNotice}
                  </p>
                )}

                {rateSchedules.length > 0 && (
                  <div className="overflow-x-auto border border-stone-200 rounded-lg">
                    <table className="w-full text-left border-collapse text-sm">
                      <thead>
                        <tr className="bg-stone-100 text-stone-700 text-xs uppercase tracking-wider">
                          <th className="py-2.5 px-4">Room / Unit</th>
                          <th className="py-2.5 px-4">Date Window</th>
                          <th className="py-2.5 px-4">Label</th>
                          <th className="py-2.5 px-4">Scheduled Rate</th>
                          <th className="py-2.5 px-4 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-100">
                        {rateSchedules.map((rule) => (
                          <tr key={rule.id} className="hover:bg-stone-50">
                            <td className="py-2.5 px-4 font-semibold">
                              {rule.location} &bull; {rule.unitName} (
                              <span className="font-mono text-xs">
                                {rule.unitCode}
                              </span>
                              )
                            </td>
                            <td className="py-2.5 px-4 font-mono text-xs">
                              {rule.startDate} &rarr; {rule.endDate}
                            </td>
                            <td className="py-2.5 px-4 text-xs text-stone-700">
                              {rule.label || 'Scheduled Rate'}
                            </td>
                            <td className="py-2.5 px-4 font-bold text-[#dfa974]">
                              {formatMoneyFromNGN(
                                rule.scheduledRateNGN,
                                currency
                              )}
                            </td>
                            <td className="py-2.5 px-4 text-right">
                              <button
                                type="button"
                                onClick={() => handleRemoveRateSchedule(rule.id)}
                                className="text-xs font-semibold text-rose-600 hover:underline cursor-pointer"
                              >
                                Remove Schedule
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </section>
          )}

          {/* Page 2: Multi-Currency FX Benchmarks */}
          {effectivePage === 'fx' && isPagePermitted('fx') && (
            <section className="space-y-3">
              <h2 className="font-serif text-xl font-bold text-stone-900">
                Multi-Currency FX Benchmarks (NGN Base)
              </h2>
              <form
                onSubmit={handleSaveFxRates}
                className="bg-white border border-stone-200 rounded-xl p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-end"
              >
                <div>
                  <label className="block text-xs font-semibold text-stone-600 mb-1">
                    NGN per 1 USD ($)
                  </label>
                  <input
                    type="number"
                    value={ngnPerUsd}
                    onChange={(e) => setNgnPerUsd(e.target.value)}
                    className="w-full border border-stone-300 rounded px-3 py-2 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-stone-600 mb-1">
                    NGN per 1 EUR (&euro;)
                  </label>
                  <input
                    type="number"
                    value={ngnPerEur}
                    onChange={(e) => setNgnPerEur(e.target.value)}
                    className="w-full border border-stone-300 rounded px-3 py-2 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-stone-600 mb-1">
                    NGN per 1 GBP (&pound;)
                  </label>
                  <input
                    type="number"
                    value={ngnPerGbp}
                    onChange={(e) => setNgnPerGbp(e.target.value)}
                    className="w-full border border-stone-300 rounded px-3 py-2 text-sm"
                  />
                </div>

                <button
                  type="submit"
                  className="bg-[#19191a] hover:bg-stone-800 text-white text-xs font-semibold uppercase tracking-wider px-4 py-2.5 rounded transition cursor-pointer"
                >
                  Update FX Rates
                </button>

                {fxMessage && (
                  <p className="sm:col-span-2 lg:col-span-4 text-xs font-medium text-stone-700 bg-stone-50 border border-stone-200 rounded p-2">
                    {fxMessage}
                  </p>
                )}
              </form>
            </section>
          )}

          {/* Page 3: Audit Log */}
          {effectivePage === 'audit' && isPagePermitted('audit') && (
            <section className="space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <h2 className="font-serif text-xl font-bold text-stone-900">
                  Audit Log ({filteredAuditLogs.length})
                </h2>
                <button
                  type="button"
                  onClick={handleExportInventoryAndAuditCsv}
                  className="border border-stone-300 bg-white hover:border-[#dfa974] text-stone-800 text-xs font-semibold uppercase tracking-wider px-3.5 py-1.5 rounded transition self-start sm:self-auto cursor-pointer"
                >
                  Export Inventory &amp; Audit CSV
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {AUDIT_ACTION_FILTERS.map((act) => {
                  const active = auditActionFilter === act;
                  return (
                    <button
                      key={act}
                      type="button"
                      onClick={() => setAuditActionFilter(act)}
                      className={`px-3 py-1 rounded-full text-xs font-semibold transition cursor-pointer ${
                        active
                          ? 'bg-[#19191a] text-white'
                          : 'bg-white text-stone-700 border border-stone-200 hover:border-[#dfa974]'
                      }`}
                    >
                      {act === 'ALL' ? 'All Actions' : act}
                    </button>
                  );
                })}
              </div>

              <div className="bg-white border border-stone-200 rounded-xl overflow-hidden shadow-xs">
                <div className="overflow-x-auto max-h-[28rem] overflow-y-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#19191a] text-stone-200 uppercase tracking-wider">
                        <th className="py-3 px-4">Time</th>
                        <th className="py-3 px-4">Actor &amp; Role</th>
                        <th className="py-3 px-4">Action</th>
                        <th className="py-3 px-4">Details</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100">
                      {filteredAuditLogs.map((log) => (
                        <tr key={log.id} className="hover:bg-stone-50">
                          <td className="py-2.5 px-4 font-mono text-stone-500">
                            {log.createdAt.replace('T', ' ').slice(0, 19)}
                          </td>
                          <td className="py-2.5 px-4 font-semibold">
                            {log.actorEmail} ({log.actorRole})
                          </td>
                          <td className="py-2.5 px-4 font-mono font-bold text-[#dfa974]">
                            {log.action}
                          </td>
                          <td className="py-2.5 px-4 text-stone-700">
                            {log.details}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          )}

          {/* Page 4: Inventory System */}
          {effectivePage === 'inventory' && isPagePermitted('inventory') && (
            <section className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <h2 className="font-serif text-xl font-bold text-stone-900">
                  Inventory System ({filteredInventory.length} Items Shown)
                </h2>
                <button
                  type="button"
                  onClick={handleExportInventoryAndAuditCsv}
                  className="border border-stone-300 bg-white hover:border-[#dfa974] text-stone-800 text-xs font-semibold uppercase tracking-wider px-3.5 py-1.5 rounded transition self-start sm:self-auto cursor-pointer"
                >
                  Export Inventory &amp; Audit CSV
                </button>
              </div>

              {lowStockAlerts.length > 0 && (
                <div className="bg-rose-50/80 border border-rose-200 rounded-xl p-4 space-y-2">
                  <p className="text-xs font-bold uppercase tracking-wider text-rose-800">
                    Low-Stock Reorder Alerts ({lowStockAlerts.length})
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {lowStockAlerts.map((alertItem) => (
                      <div
                        key={alertItem.id}
                        className="bg-white border border-rose-200 rounded-lg px-3 py-1.5 text-xs flex items-center gap-2"
                      >
                        <span className="font-semibold text-stone-900">
                          {alertItem.name} ({alertItem.location}):{' '}
                          <strong className="text-rose-700">
                            {alertItem.quantity} {alertItem.unitLabel}
                          </strong>
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            handleQuickPoDraftForLowStock(alertItem)
                          }
                          className="text-[11px] font-bold text-[#dfa974] hover:underline cursor-pointer"
                        >
                          Draft PO
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="bg-white border border-stone-200 rounded-xl p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h3 className="font-serif text-base font-bold text-stone-900">
                      Create Item List ({stockItemList.length} Defined Items)
                    </h3>
                    <p className="text-xs text-stone-500">
                      Create stock items once here, then select an item from the
                      list to fill the stock entry form or supplier invoice.
                    </p>
                  </div>

                  {stockItemList.length > 0 && (
                    <select
                      value={selectedMasterItemId}
                      onChange={(e) =>
                        handleSelectStockItemFromList(e.target.value)
                      }
                      className="border border-stone-300 bg-white rounded px-3 py-2 text-xs font-semibold text-stone-800"
                    >
                      <option value="">Select from Created Item List...</option>
                      {stockItemList.map((it) => (
                        <option key={it.id} value={it.id}>
                          {it.sku} — {it.name} ({it.department})
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                <form
                  onSubmit={handleCreateStockItemInList}
                  className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-2.5 items-end"
                >
                  <div>
                    <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                      SKU
                    </label>
                    <input
                      type="text"
                      value={masterSku}
                      onChange={(e) => setMasterSku(e.target.value)}
                      className="w-full border border-stone-300 bg-white rounded px-2.5 py-2 text-sm"
                    />
                  </div>
                  <div className="lg:col-span-2">
                    <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                      Item Name
                    </label>
                    <input
                      type="text"
                      value={masterName}
                      onChange={(e) => setMasterName(e.target.value)}
                      className="w-full border border-stone-300 bg-white rounded px-2.5 py-2 text-sm"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                      Department
                    </label>
                    <select
                      value={masterDepartment}
                      onChange={(e) =>
                        setMasterDepartment(
                          e.target.value as InventoryItem['department']
                        )
                      }
                      className="w-full border border-stone-300 bg-white rounded px-2 py-2 text-sm"
                    >
                      <option value="Kitchen">Kitchen</option>
                      <option value="Bar">Bar</option>
                      <option value="Housekeeping">Housekeeping</option>
                      <option value="Maintenance">Maintenance</option>
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                        Unit
                      </label>
                      <input
                        type="text"
                        value={masterUnitLabel}
                        onChange={(e) => setMasterUnitLabel(e.target.value)}
                        className="w-full border border-stone-300 bg-white rounded px-2 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                        Reorder
                      </label>
                      <input
                        type="number"
                        value={masterReorderLevel}
                        onChange={(e) => setMasterReorderLevel(e.target.value)}
                        className="w-full border border-stone-300 bg-white rounded px-2 py-2 text-sm"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                      Sales Price (NGN)
                    </label>
                    <input
                      type="number"
                      value={masterSalesPriceNGN}
                      onChange={(e) => setMasterSalesPriceNGN(e.target.value)}
                      className="w-full border border-stone-300 bg-white rounded px-2.5 py-2 text-sm"
                    />
                  </div>
                  <button
                    type="submit"
                    className="bg-[#19191a] hover:bg-stone-800 text-white text-xs font-semibold uppercase tracking-wider px-3 py-2.5 rounded transition cursor-pointer"
                  >
                    + Add to Item List
                  </button>
                </form>
              </div>

              <form
                onSubmit={handleSaveInventory}
                className="bg-white border border-stone-200 rounded-xl p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3 items-end"
              >
                <div>
                  <label className="block text-xs font-semibold text-stone-600 mb-1">
                    SKU
                  </label>
                  <input
                    type="text"
                    value={invSku}
                    onChange={(e) => setInvSku(e.target.value)}
                    className="w-full border border-stone-300 rounded px-2.5 py-2 text-sm"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-stone-600 mb-1">
                    Item Name
                  </label>
                  <input
                    type="text"
                    value={invName}
                    onChange={(e) => setInvName(e.target.value)}
                    className="w-full border border-stone-300 rounded px-2.5 py-2 text-sm"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-stone-600 mb-1">
                    Department
                  </label>
                  <select
                    value={invDepartment}
                    onChange={(e) =>
                      setInvDepartment(
                        e.target.value as InventoryItem['department']
                      )
                    }
                    className="w-full border border-stone-300 rounded px-2.5 py-2 text-sm"
                  >
                    <option value="Kitchen">Kitchen</option>
                    <option value="Bar">Bar</option>
                    <option value="Housekeeping">Housekeeping</option>
                    <option value="Maintenance">Maintenance</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-stone-600 mb-1">
                    Location
                  </label>
                  <select
                    value={invLocation}
                    disabled={!hasAllLocationAccess}
                    onChange={(e) =>
                      setInvLocation(e.target.value as LocationName)
                    }
                    className="w-full border border-stone-300 disabled:bg-stone-100 rounded px-2.5 py-2 text-sm"
                  >
                    {ABMATO_LOCATIONS.filter((l) =>
                      allowedBranchLocations.includes(l.id)
                    ).map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">
                      Qty
                    </label>
                    <input
                      type="number"
                      value={invQty}
                      onChange={(e) => setInvQty(e.target.value)}
                      className="w-full border border-stone-300 rounded px-2 py-2 text-sm"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">
                      Unit
                    </label>
                    <input
                      type="text"
                      value={invUnitLabel}
                      onChange={(e) => setInvUnitLabel(e.target.value)}
                      className="w-full border border-stone-300 rounded px-2 py-2 text-sm"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-stone-600 mb-1">
                    Sales Price (NGN)
                  </label>
                  <input
                    type="number"
                    value={invSalesPriceNGN}
                    onChange={(e) => setInvSalesPriceNGN(e.target.value)}
                    className="w-full border border-stone-300 rounded px-2.5 py-2 text-sm"
                  />
                </div>
                <button
                  type="submit"
                  className="bg-[#dfa974] hover:bg-[#c9925c] text-white text-xs font-semibold uppercase tracking-wider px-4 py-2.5 rounded transition cursor-pointer"
                >
                  Save Stock
                </button>
                {invMessage && (
                  <p className="sm:col-span-2 lg:col-span-7 text-xs font-medium text-stone-700 bg-stone-50 border border-stone-200 rounded p-2">
                    {invMessage}
                  </p>
                )}
              </form>

              <div className="bg-white border border-stone-200 rounded-xl overflow-hidden shadow-xs">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="bg-stone-100 text-stone-700 text-xs uppercase tracking-wider">
                        <th className="py-3 px-4">SKU</th>
                        <th className="py-3 px-4">Item</th>
                        <th className="py-3 px-4">Department</th>
                        <th className="py-3 px-4">Location</th>
                        <th className="py-3 px-4">Stock Level</th>
                        <th className="py-3 px-4">Sales Price ({currency})</th>
                        <th className="py-3 px-4 text-right">Reorder</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100">
                      {filteredInventory.map((item) => {
                        const lowStock = item.quantity <= item.reorderLevel;
                        return (
                          <tr key={item.id} className="hover:bg-stone-50">
                            <td className="py-2.5 px-4 font-mono text-xs">
                              {item.sku}
                            </td>
                            <td className="py-2.5 px-4 font-medium">
                              {item.name}
                            </td>
                            <td className="py-2.5 px-4 text-xs">
                              {item.department}
                            </td>
                            <td className="py-2.5 px-4 text-xs font-semibold">
                              {item.location}
                            </td>
                            <td className="py-2.5 px-4 text-xs font-bold">
                              <span
                                className={
                                  lowStock ? 'text-rose-600' : 'text-emerald-700'
                                }
                              >
                                {item.quantity} {item.unitLabel}
                                {lowStock ? ' (Low Stock)' : ''}
                              </span>
                            </td>
                            <td
                              onDoubleClick={() =>
                                handleDoubleClickInventorySalesPrice(item)
                              }
                              title={
                                canManageInventory
                                  ? 'Double-click to move sales price & item to top editor'
                                  : 'Requires MANAGE_INVENTORY permission'
                              }
                              className={`py-2.5 px-4 font-bold text-[#dfa974] select-none ${
                                canManageInventory
                                  ? 'cursor-pointer hover:bg-amber-50/90 underline decoration-dotted underline-offset-4'
                                  : 'cursor-not-allowed opacity-80'
                              }`}
                            >
                              {formatMoneyFromNGN(
                                item.salesPriceNGN ?? 0,
                                currency
                              )}
                            </td>
                            <td className="py-2.5 px-4 text-right">
                              <button
                                type="button"
                                onClick={() =>
                                  handleQuickPoDraftForLowStock(item)
                                }
                                className="text-xs font-semibold text-[#dfa974] hover:underline cursor-pointer"
                              >
                                Draft PO
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          )}

          {/* Page 5: Reservations & Payment Ledger */}
          {effectivePage === 'bookings' && isPagePermitted('bookings') && (
            <section className="space-y-4">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <h2 className="font-serif text-xl font-bold text-stone-900">
                  Reservations &amp; Payment Ledger
                </h2>
                <div className="flex flex-wrap items-center gap-2">
                  {BOOKING_STATUS_FILTERS.map((st) => {
                    const active = bookingStatusFilter === st;
                    return (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setBookingStatusFilter(st)}
                        className={`px-3 py-1 rounded-full text-xs font-semibold transition cursor-pointer ${
                          active
                            ? 'bg-[#19191a] text-white'
                            : 'bg-white text-stone-700 border border-stone-200 hover:border-[#dfa974]'
                        }`}
                      >
                        {st === 'All' ? 'All Statuses' : st}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={handleExportBookingsCsv}
                    className="border border-stone-300 bg-white hover:border-[#dfa974] text-stone-800 text-xs font-semibold uppercase tracking-wider px-3.5 py-1.5 rounded transition cursor-pointer"
                  >
                    Export Bookings CSV
                  </button>
                </div>
              </div>

              {bookingActionMsg && (
                <p className="text-xs font-medium text-stone-800 bg-white border border-stone-200 rounded-lg p-2.5">
                  {bookingActionMsg}
                </p>
              )}

              <div className="bg-white border border-stone-200 rounded-xl overflow-hidden shadow-xs">
                {isLoading ? (
                  <div className="p-10 text-center text-sm text-stone-500">
                    Loading reservations from server...
                  </div>
                ) : errorMsg ? (
                  <div className="p-10 text-center text-sm text-red-600 font-medium">
                    {errorMsg}
                  </div>
                ) : filteredBookings.length === 0 ? (
                  <div className="p-10 text-center space-y-2">
                    <p className="font-serif text-lg font-bold text-stone-900">
                      No reservations found
                    </p>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-sm">
                      <thead>
                        <tr className="bg-[#19191a] text-stone-200 text-xs uppercase tracking-wider">
                          <th className="py-3.5 px-4">Reference</th>
                          <th className="py-3.5 px-4">Location &amp; Room</th>
                          <th className="py-3.5 px-4">Guest</th>
                          <th className="py-3.5 px-4">Stay Dates</th>
                          <th className="py-3.5 px-4">Gateway</th>
                          <th className="py-3.5 px-4">Amount ({currency})</th>
                          <th className="py-3.5 px-4">Status</th>
                          <th className="py-3.5 px-4 text-right">
                            Check-In / Lifecycle
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-100">
                        {filteredBookings.map((item) => {
                          const statusVal =
                            item.status as ReservationLifecycleStatus;
                          const hasPickup = Boolean(
                            item.guest.specialRequests &&
                              item.guest.specialRequests
                                .toLowerCase()
                                .includes('pickup')
                          );
                          const branchPhone =
                            BRANCH_PHONE_LINES[item.unit.location];
                          return (
                            <tr
                              key={item.bookingReference}
                              className="hover:bg-stone-50"
                            >
                              <td className="py-3.5 px-4 font-mono text-xs font-semibold text-stone-900">
                                {item.bookingReference}
                              </td>
                              <td className="py-3.5 px-4">
                                <p className="font-semibold text-stone-900">
                                  {item.unit.name}
                                </p>
                                <p className="text-xs text-stone-500">
                                  {item.unit.location} ({item.unit.unitCode})
                                  {branchPhone ? ` • ${branchPhone}` : ''}
                                </p>
                              </td>
                              <td className="py-3.5 px-4">
                                <p className="font-medium text-stone-900">
                                  {item.guest.fullName}
                                </p>
                                <p className="text-xs text-stone-500">
                                  {item.guest.email}
                                </p>
                                {hasPickup && (
                                  <span className="inline-block mt-1 text-[10px] font-bold px-2 py-0.5 rounded bg-amber-100 text-amber-900">
                                    Pickup Ride Requested
                                  </span>
                                )}
                              </td>
                              <td className="py-3.5 px-4 text-xs text-stone-700">
                                {item.quote.checkIn} &rarr;{' '}
                                {item.quote.checkOut} ({item.quote.nights}n)
                              </td>
                              <td className="py-3.5 px-4 text-xs font-semibold text-stone-800">
                                {item.gateway}
                              </td>
                              <td className="py-3.5 px-4 font-bold text-[#dfa974]">
                                {formatMoneyFromNGN(
                                  item.quote.totalAmountNGN,
                                  currency
                                )}
                              </td>
                              <td className="py-3.5 px-4">
                                <span
                                  className={`inline-block text-[11px] font-bold px-2.5 py-0.5 rounded ${
                                    statusVal === 'CHECKED_IN'
                                      ? 'bg-sky-100 text-sky-800'
                                      : statusVal === 'CANCELLED'
                                      ? 'bg-rose-100 text-rose-800'
                                      : statusVal === 'COMPLETED'
                                      ? 'bg-stone-200 text-stone-800'
                                      : 'bg-emerald-100 text-emerald-800'
                                  }`}
                                >
                                  {statusVal}
                                </span>
                              </td>
                              <td className="py-3.5 px-4 text-right whitespace-nowrap space-x-2">
                                {statusVal === 'CONFIRMED' && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleReservationLifecycleAction(
                                        item.bookingReference,
                                        'CHECKED_IN'
                                      )
                                    }
                                    className="text-xs font-semibold text-sky-700 hover:underline cursor-pointer"
                                  >
                                    Check In
                                  </button>
                                )}
                                {(statusVal === 'CONFIRMED' ||
                                  statusVal === 'CHECKED_IN') && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleReservationLifecycleAction(
                                        item.bookingReference,
                                        'COMPLETED'
                                      )
                                    }
                                    className="text-xs font-semibold text-emerald-700 hover:underline cursor-pointer"
                                  >
                                    Check Out
                                  </button>
                                )}
                                {statusVal !== 'CANCELLED' &&
                                  statusVal !== 'COMPLETED' && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleReservationLifecycleAction(
                                          item.bookingReference,
                                          'CANCELLED'
                                        )
                                      }
                                      className="text-xs font-semibold text-rose-600 hover:underline cursor-pointer"
                                    >
                                      Cancel
                                    </button>
                                  )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setFolioCopiedMsg(null);
                                    setFolioOffset({ x: 0, y: 0 });
                                    setSelectedBooking(item);
                                  }}
                                  className="text-xs font-semibold text-[#dfa974] hover:underline cursor-pointer"
                                >
                                  Folio
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </section>
          )}

          {/* Page 5B: Payment Log */}
          {effectivePage === 'payment-log' &&
            isPagePermitted('payment-log') && (
              <section className="space-y-4">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div>
                    <h2 className="font-serif text-xl font-bold text-stone-900">
                      Flutterwave Payment Log ({filteredPaymentLogs.length})
                    </h2>
                    <p className="text-xs text-stone-500">
                      Confirms payments across initial advance bookings, walk-in
                      guest bookings, callback verifications, and webhooks.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {PAYMENT_SOURCE_FILTERS.map((src) => {
                      const active = paymentSourceFilter === src;
                      return (
                        <button
                          key={src}
                          type="button"
                          onClick={() => setPaymentSourceFilter(src)}
                          className={`px-3 py-1 rounded-full text-xs font-semibold transition cursor-pointer ${
                            active
                              ? 'bg-[#19191a] text-white'
                              : 'bg-white text-stone-700 border border-stone-200 hover:border-[#dfa974]'
                          }`}
                        >
                          {src === 'All' ? 'All Sources' : src}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {PAYMENT_STATUS_FILTERS.map((st) => {
                    const active = paymentStatusFilter === st;
                    return (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setPaymentStatusFilter(st)}
                        className={`px-3 py-1 rounded-full text-xs font-semibold transition cursor-pointer ${
                          active
                            ? 'bg-[#dfa974] text-white'
                            : 'bg-white text-stone-700 border border-stone-200 hover:border-[#dfa974]'
                        }`}
                      >
                        {st === 'All' ? 'All Statuses' : st}
                      </button>
                    );
                  })}
                </div>

                <div className="bg-white border border-stone-200 rounded-xl overflow-hidden shadow-xs">
                  {filteredPaymentLogs.length === 0 ? (
                    <div className="p-10 text-center text-sm text-stone-500">
                      No Flutterwave payment log entries match the active
                      filters.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-sm">
                        <thead>
                          <tr className="bg-[#19191a] text-stone-200 text-xs uppercase tracking-wider">
                            <th className="py-3.5 px-4">Time</th>
                            <th className="py-3.5 px-4">Booking / Tx Ref</th>
                            <th className="py-3.5 px-4">Source</th>
                            <th className="py-3.5 px-4">Guest &amp; Location</th>
                            <th className="py-3.5 px-4">Amount ({currency})</th>
                            <th className="py-3.5 px-4">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-stone-100">
                          {filteredPaymentLogs.map((entry) => (
                            <tr key={entry.id} className="hover:bg-stone-50">
                              <td className="py-3 px-4 font-mono text-xs text-stone-500 whitespace-nowrap">
                                {entry.recordedAt.replace('T', ' ').slice(0, 19)}
                              </td>
                              <td className="py-3 px-4 text-xs">
                                <p className="font-mono font-bold text-stone-900">
                                  {entry.bookingReference ||
                                    entry.paymentReference}
                                </p>
                                {entry.bookingReference && (
                                  <p className="font-mono text-[11px] text-stone-500">
                                    Tx: {entry.paymentReference}
                                  </p>
                                )}
                              </td>
                              <td className="py-3 px-4 text-xs">
                                <span className="inline-block font-semibold px-2.5 py-0.5 rounded bg-amber-50 text-amber-900 border border-amber-200">
                                  {entry.source}
                                </span>
                                {entry.channel && (
                                  <p className="text-[11px] text-stone-500 mt-0.5">
                                    {entry.channel}
                                  </p>
                                )}
                              </td>
                              <td className="py-3 px-4 text-xs">
                                <p className="font-semibold text-stone-900">
                                  {entry.guestName || 'Guest'}
                                </p>
                                <p className="text-stone-500">
                                  {entry.guestEmail || '—'}
                                  {entry.location
                                    ? ` • ${entry.location}`
                                    : ''}
                                </p>
                              </td>
                              <td className="py-3 px-4 font-bold text-[#dfa974] whitespace-nowrap">
                                {formatMoneyFromNGN(entry.amountNGN, currency)}
                              </td>
                              <td className="py-3 px-4">
                                <span
                                  className={`inline-block text-[11px] font-bold px-2.5 py-0.5 rounded ${
                                    entry.status === 'SUCCESS'
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : entry.status === 'PENDING'
                                      ? 'bg-amber-100 text-amber-800'
                                      : 'bg-rose-100 text-rose-800'
                                  }`}
                                >
                                  {entry.status}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </section>
            )}

          {/* Page 6: Live Room Service, Bar & Kitchen Queue */}
          {effectivePage === 'service' && isPagePermitted('service') && (
            <section className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <h2 className="font-serif text-xl font-bold text-stone-900">
                  Live Room Service, Bar &amp; Kitchen Queue (
                  {filteredServiceRequests.length})
                </h2>

                <div className="flex flex-wrap items-center gap-2">
                  {DEPARTMENT_FILTERS.map((dept) => {
                    const active = departmentFilter === dept;
                    return (
                      <button
                        key={dept}
                        type="button"
                        onClick={() => setDepartmentFilter(dept)}
                        className={`px-3 py-1 rounded-full text-xs font-semibold transition cursor-pointer ${
                          active
                            ? 'bg-[#dfa974] text-white'
                            : 'bg-white text-stone-700 border border-stone-200 hover:border-[#dfa974]'
                        }`}
                      >
                        {dept}
                      </button>
                    );
                  })}
                </div>
              </div>

              {serviceStatusMsg && (
                <p className="text-xs font-medium text-stone-800 bg-white border border-stone-200 rounded-lg p-2.5">
                  {serviceStatusMsg}
                </p>
              )}

              <div className="bg-white border border-stone-200 rounded-xl overflow-hidden shadow-xs">
                {filteredServiceRequests.length === 0 ? (
                  <div className="p-8 text-center text-sm text-stone-500">
                    No Room Service, Bar, or Kitchen requests match the current
                    filter.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-sm">
                      <thead>
                        <tr className="bg-[#19191a] text-stone-200 text-xs uppercase tracking-wider">
                          <th className="py-3 px-4">Ticket</th>
                          <th className="py-3 px-4">Department</th>
                          <th className="py-3 px-4">Location &amp; Room</th>
                          <th className="py-3 px-4">Guest &amp; Items</th>
                          <th className="py-3 px-4">Est. ({currency})</th>
                          <th className="py-3 px-4">Status</th>
                          <th className="py-3 px-4 text-right">Dispatch</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-100">
                        {filteredServiceRequests.map((req) => (
                          <tr key={req.requestId} className="hover:bg-stone-50">
                            <td className="py-3 px-4 font-mono text-xs font-semibold">
                              {req.requestId}
                            </td>
                            <td className="py-3 px-4 font-semibold text-stone-900">
                              {req.department}
                            </td>
                            <td className="py-3 px-4 text-xs">
                              <span className="font-semibold">
                                {req.location}
                              </span>{' '}
                              &mdash; {req.roomOrApartment}
                            </td>
                            <td className="py-3 px-4 text-xs">
                              <p className="font-semibold text-stone-900">
                                {req.guestName}
                              </p>
                              <p className="text-stone-600">{req.itemsSummary}</p>
                            </td>
                            <td className="py-3 px-4 font-bold text-[#dfa974]">
                              {req.estimatedTotalNGN === 0
                                ? 'Complimentary'
                                : formatMoneyFromNGN(
                                    req.estimatedTotalNGN,
                                    currency
                                  )}
                            </td>
                            <td className="py-3 px-4">
                              <span
                                className={`inline-block text-[11px] font-bold px-2.5 py-0.5 rounded ${
                                  req.status === 'DELIVERED'
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : req.status === 'PREPARING'
                                    ? 'bg-amber-100 text-amber-800'
                                    : 'bg-stone-100 text-stone-800'
                                }`}
                              >
                                {req.status}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-right space-x-2">
                              {req.status === 'RECEIVED' && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleServiceStatusChange(
                                      req.requestId,
                                      'PREPARING'
                                    )
                                  }
                                  className="text-xs font-semibold text-amber-700 hover:underline cursor-pointer"
                                >
                                  Prepare
                                </button>
                              )}
                              {req.status !== 'DELIVERED' && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleServiceStatusChange(
                                      req.requestId,
                                      'DELIVERED'
                                    )
                                  }
                                  className="text-xs font-semibold text-emerald-700 hover:underline cursor-pointer"
                                >
                                  Deliver
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </section>
          )}

          {/* Page 6B: Menu Chart Management */}
          {effectivePage === 'menu-chart' && isPagePermitted('menu-chart') && (
            <section className="bg-white border border-stone-200 rounded-xl p-5 space-y-5 shadow-xs">
              <div>
                <h2 className="font-serif text-xl font-bold text-stone-900">
                  Menu Chart Management ({menuChartItems.length} Items)
                </h2>
                <p className="text-xs text-stone-500">
                  Create, edit menu items and prices, toggle availability, or
                  remove items without code.
                </p>
              </div>

              <form
                onSubmit={handleSaveMenuItem}
                className="bg-[#f9f8f6] border border-stone-200 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end"
              >
                <div>
                  <label className="block text-xs font-semibold text-stone-600 mb-1">
                    Department
                  </label>
                  <select
                    value={menuDepartment}
                    onChange={(e) =>
                      setMenuDepartment(e.target.value as ServiceDepartment)
                    }
                    className="w-full border border-stone-300 bg-white rounded px-2.5 py-2 text-sm"
                  >
                    <option value="Kitchen">Kitchen</option>
                    <option value="Bar">Bar</option>
                    <option value="Room Service">Room Service</option>
                  </select>
                </div>

                <div className="lg:col-span-2">
                  <label className="block text-xs font-semibold text-stone-600 mb-1">
                    Menu Item Name
                  </label>
                  <input
                    type="text"
                    value={menuName}
                    onChange={(e) => setMenuName(e.target.value)}
                    placeholder="e.g. Grilled Croaker & Yam"
                    className="w-full border border-stone-300 bg-white rounded px-3 py-2 text-sm"
                    required
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-stone-600 mb-1">
                    Price (NGN)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={menuPriceNGN}
                    onChange={(e) => setMenuPriceNGN(e.target.value)}
                    className="w-full border border-stone-300 bg-white rounded px-3 py-2 text-sm"
                    required
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-stone-600 mb-1">
                    Description
                  </label>
                  <input
                    type="text"
                    value={menuDescription}
                    onChange={(e) => setMenuDescription(e.target.value)}
                    placeholder="Short description"
                    className="w-full border border-stone-300 bg-white rounded px-3 py-2 text-sm"
                  />
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="submit"
                    disabled={!canManageMenuChart}
                    className="bg-[#dfa974] hover:bg-[#c9925c] disabled:bg-stone-300 text-white text-xs font-semibold uppercase tracking-wider px-4 py-2.5 rounded transition cursor-pointer"
                  >
                    {editingMenuId ? 'Save Edit' : 'Add Menu'}
                  </button>
                  {editingMenuId && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingMenuId(null);
                        setMenuName('');
                        setMenuDescription('');
                      }}
                      className="border border-stone-300 bg-white text-stone-700 text-xs font-semibold px-3 py-2.5 rounded cursor-pointer"
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </form>

              {menuNotice && (
                <p className="text-xs font-medium text-stone-800 bg-amber-50/70 border border-amber-200 rounded-lg p-2.5">
                  {menuNotice}
                </p>
              )}

              <div className="overflow-x-auto border border-stone-200 rounded-lg">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="bg-stone-100 text-stone-700 text-xs uppercase tracking-wider">
                      <th className="py-3 px-4">Department</th>
                      <th className="py-3 px-4">Menu Item</th>
                      <th className="py-3 px-4">Price ({currency})</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {menuChartItems.map((item) => (
                      <tr key={item.id} className="hover:bg-stone-50">
                        <td className="py-2.5 px-4 text-xs font-semibold">
                          {item.department}
                        </td>
                        <td className="py-2.5 px-4">
                          <p className="font-semibold text-stone-900">
                            {item.name}
                          </p>
                          {item.description && (
                            <p className="text-xs text-stone-500">
                              {item.description}
                            </p>
                          )}
                        </td>
                        <td className="py-2.5 px-4 font-bold text-[#dfa974]">
                          {formatMoneyFromNGN(item.priceNGN, currency)}
                        </td>
                        <td className="py-2.5 px-4 text-xs font-bold">
                          {item.isAvailable ? 'AVAILABLE' : 'HIDDEN'}
                        </td>
                        <td className="py-2.5 px-4 text-right whitespace-nowrap space-x-2">
                          <button
                            type="button"
                            onClick={() => handleStartEditMenuItem(item)}
                            className="text-xs font-semibold text-stone-800 hover:underline cursor-pointer"
                          >
                            Edit / Price
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleToggleMenuAvailability(item)}
                            className="text-xs font-semibold text-amber-700 hover:underline cursor-pointer"
                          >
                            {item.isAvailable ? 'Hide' : 'Show'}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteMenuItem(item.id)}
                            className="text-xs font-semibold text-rose-600 hover:underline cursor-pointer"
                          >
                            Delete
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Page 7: Purchase Management */}
          {effectivePage === 'purchase' && isPagePermitted('purchase') && (
            <section className="bg-white border border-stone-200 rounded-xl p-5 space-y-5 shadow-xs">
              <div>
                <h2 className="font-serif text-xl font-bold text-stone-900">
                  Purchase Management
                </h2>
              </div>

              <div className="flex flex-wrap gap-2 border-b border-stone-200 pb-3">
                {purchaseSubTabs.map((sub) => {
                  const active = purchaseSubTab === sub.id;
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => {
                        setPurchaseSubTab(sub.id);
                        setPurchaseNotice(null);
                      }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                        active
                          ? 'bg-[#dfa974] text-white shadow-xs'
                          : 'bg-[#f9f8f6] text-stone-700 hover:bg-amber-50 border border-stone-200'
                      }`}
                    >
                      {sub.label}
                      {typeof sub.count === 'number' ? ` (${sub.count})` : ''}
                    </button>
                  );
                })}
              </div>

              {purchaseNotice && (
                <p className="text-xs font-medium text-stone-800 bg-amber-50/70 border border-amber-200 rounded-lg p-2.5">
                  {purchaseNotice}
                </p>
              )}

              {purchaseSubTab === 'supplier' && (
                <form
                  onSubmit={handleCreateSupplier}
                  className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end"
                >
                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">
                      Supplier Code
                    </label>
                    <input
                      type="text"
                      value={supCode}
                      onChange={(e) => setSupCode(e.target.value)}
                      className="w-full border border-stone-300 rounded px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">
                      Supplier Name
                    </label>
                    <input
                      type="text"
                      value={supName}
                      onChange={(e) => setSupName(e.target.value)}
                      className="w-full border border-stone-300 rounded px-3 py-2 text-sm"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">
                      Contact Person
                    </label>
                    <input
                      type="text"
                      value={supContact}
                      onChange={(e) => setSupContact(e.target.value)}
                      className="w-full border border-stone-300 rounded px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">
                      Location
                    </label>
                    <select
                      value={supLocation}
                      disabled={!hasAllLocationAccess}
                      onChange={(e) =>
                        setSupLocation(e.target.value as LocationName | 'ALL')
                      }
                      className="w-full border border-stone-300 disabled:bg-stone-100 rounded px-3 py-2 text-sm"
                    >
                      {hasAllLocationAccess && (
                        <option value="ALL">ALL Locations</option>
                      )}
                      {allowedBranchLocations.map((loc) => (
                        <option key={loc} value={loc}>
                          {loc}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">
                      Email
                    </label>
                    <input
                      type="email"
                      value={supEmail}
                      onChange={(e) => setSupEmail(e.target.value)}
                      className="w-full border border-stone-300 rounded px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">
                      Phone
                    </label>
                    <input
                      type="text"
                      value={supPhone}
                      onChange={(e) => setSupPhone(e.target.value)}
                      className="w-full border border-stone-300 rounded px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">
                      Category &amp; Terms
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={supCategory}
                        onChange={(e) => setSupCategory(e.target.value)}
                        className="border border-stone-300 rounded px-2 py-2 text-sm"
                      />
                      <input
                        type="text"
                        value={supTerms}
                        onChange={(e) => setSupTerms(e.target.value)}
                        className="border border-stone-300 rounded px-2 py-2 text-sm"
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    className="bg-[#19191a] hover:bg-stone-800 text-white text-xs font-semibold uppercase tracking-wider px-4 py-2.5 rounded transition cursor-pointer"
                  >
                    Save Supplier
                  </button>
                </form>
              )}

              {purchaseSubTab === 'suppliers' && (
                <div className="overflow-x-auto border border-stone-200 rounded-lg">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="bg-stone-100 text-stone-700 text-xs uppercase tracking-wider">
                        <th className="py-3 px-4">Code</th>
                        <th className="py-3 px-4">Supplier</th>
                        <th className="py-3 px-4">Contact</th>
                        <th className="py-3 px-4">Location</th>
                        <th className="py-3 px-4">Category</th>
                        <th className="py-3 px-4">Terms</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100">
                      {filteredSuppliers.map((s) => (
                        <tr key={s.id} className="hover:bg-stone-50">
                          <td className="py-2.5 px-4 font-mono text-xs">
                            {s.code}
                          </td>
                          <td className="py-2.5 px-4 font-semibold">
                            {s.name}
                          </td>
                          <td className="py-2.5 px-4 text-xs">
                            {s.contactPerson} &bull; {s.phone}
                          </td>
                          <td className="py-2.5 px-4 text-xs font-semibold">
                            {s.location}
                          </td>
                          <td className="py-2.5 px-4 text-xs">{s.category}</td>
                          <td className="py-2.5 px-4 text-xs">
                            {s.paymentTerms}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {purchaseSubTab === 'purchase-orders' && (
                <div className="space-y-4">
                  <form
                    onSubmit={handleCreatePurchaseOrder}
                    className="bg-[#f9f8f6] border border-stone-200 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end"
                  >
                    <div>
                      <label className="block text-xs font-semibold text-stone-600 mb-1">
                        Supplier
                      </label>
                      <select
                        value={poSupplierId}
                        onChange={(e) => setPoSupplierId(e.target.value)}
                        className="w-full border border-stone-300 bg-white rounded px-2.5 py-2 text-sm"
                      >
                        {suppliers.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-stone-600 mb-1">
                        Location
                      </label>
                      <select
                        value={poLocation}
                        disabled={!hasAllLocationAccess}
                        onChange={(e) =>
                          setPoLocation(e.target.value as LocationName)
                        }
                        className="w-full border border-stone-300 disabled:bg-stone-100 bg-white rounded px-2.5 py-2 text-sm"
                      >
                        {ABMATO_LOCATIONS.filter((l) =>
                          allowedBranchLocations.includes(l.id)
                        ).map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-stone-600 mb-1">
                        Items Summary
                      </label>
                      <input
                        type="text"
                        value={poItemsSummary}
                        onChange={(e) => setPoItemsSummary(e.target.value)}
                        className="w-full border border-stone-300 bg-white rounded px-2.5 py-2 text-sm"
                        required
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-stone-600 mb-1">
                        Total (NGN)
                      </label>
                      <input
                        type="number"
                        value={poAmountNGN}
                        onChange={(e) => setPoAmountNGN(e.target.value)}
                        className="w-full border border-stone-300 bg-white rounded px-2.5 py-2 text-sm"
                        required
                      />
                    </div>
                    <button
                      type="submit"
                      className="bg-[#dfa974] hover:bg-[#c9925c] text-white text-xs font-semibold uppercase tracking-wider px-4 py-2.5 rounded transition cursor-pointer"
                    >
                      Create PO
                    </button>
                  </form>

                  <div className="overflow-x-auto border border-stone-200 rounded-lg">
                    <table className="w-full text-left border-collapse text-sm">
                      <thead>
                        <tr className="bg-stone-100 text-stone-700 text-xs uppercase tracking-wider">
                          <th className="py-3 px-4">PO #</th>
                          <th className="py-3 px-4">Supplier</th>
                          <th className="py-3 px-4">Location &amp; Items</th>
                          <th className="py-3 px-4">Amount ({currency})</th>
                          <th className="py-3 px-4">Status</th>
                          <th className="py-3 px-4 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-100">
                        {filteredPurchaseOrders.map((po) => (
                          <tr key={po.id} className="hover:bg-stone-50">
                            <td className="py-2.5 px-4 font-mono text-xs font-semibold">
                              {po.poNumber}
                            </td>
                            <td className="py-2.5 px-4 font-medium">
                              {po.supplierName}
                            </td>
                            <td className="py-2.5 px-4 text-xs">
                              <strong>{po.location}</strong> &mdash;{' '}
                              {po.itemsSummary}
                            </td>
                            <td className="py-2.5 px-4 font-bold text-[#dfa974]">
                              {formatMoneyFromNGN(po.totalAmountNGN, currency)}
                            </td>
                            <td className="py-2.5 px-4 text-xs font-bold">
                              {po.status}
                            </td>
                            <td className="py-2.5 px-4 text-right">
                              {po.status !== 'RECEIVED' && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleAdvancePoStatus(po.id, 'RECEIVED')
                                  }
                                  className="text-xs font-semibold text-emerald-700 hover:underline cursor-pointer"
                                >
                                  Mark Received
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {purchaseSubTab === 'invoices' && (
                <div className="space-y-5">
                  <form
                    onSubmit={handleCreatePurchaseInvoice}
                    className="bg-[#f9f8f6] border border-stone-200 rounded-lg p-4 space-y-4"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
                      <div>
                        <label className="block text-xs font-semibold text-stone-600 mb-1">
                          Supplier Invoice #
                        </label>
                        <input
                          type="text"
                          value={invNumber}
                          onChange={(e) => setInvNumber(e.target.value)}
                          className="w-full border border-stone-300 bg-white rounded px-2.5 py-2 text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-stone-600 mb-1">
                          PO #
                        </label>
                        <input
                          type="text"
                          value={invPoNumber}
                          onChange={(e) => setInvPoNumber(e.target.value)}
                          className="w-full border border-stone-300 bg-white rounded px-2.5 py-2 text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-stone-600 mb-1">
                          Supplier
                        </label>
                        <select
                          value={invSupplierId}
                          onChange={(e) => setInvSupplierId(e.target.value)}
                          className="w-full border border-stone-300 bg-white rounded px-2.5 py-2 text-sm"
                        >
                          {suppliers.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-stone-600 mb-1">
                          Location
                        </label>
                        <select
                          value={pinvLocation}
                          disabled={!hasAllLocationAccess}
                          onChange={(e) =>
                            setPinvLocation(e.target.value as LocationName)
                          }
                          className="w-full border border-stone-300 disabled:bg-stone-100 bg-white rounded px-2.5 py-2 text-sm"
                        >
                          {ABMATO_LOCATIONS.filter((l) =>
                            allowedBranchLocations.includes(l.id)
                          ).map((l) => (
                            <option key={l.id} value={l.id}>
                              {l.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-stone-600 mb-1">
                          Due Date
                        </label>
                        <input
                          type="date"
                          value={invDueDate}
                          onChange={(e) => setInvDueDate(e.target.value)}
                          className="w-full border border-stone-300 bg-white rounded px-2.5 py-2 text-sm"
                        />
                      </div>
                    </div>

                    <div className="border-t border-stone-200 pt-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <label className="text-xs font-semibold text-stone-700">
                        Select Reusable Item (Raises Stock Level When Saved)
                      </label>
                      <select
                        value={selectedInvoiceCatalogItemId}
                        onChange={(e) =>
                          handleSelectInvoiceCatalogItem(e.target.value)
                        }
                        className="border border-stone-300 bg-white rounded px-3 py-1.5 text-xs font-semibold text-stone-800"
                      >
                        <option value="">
                          Select from Created Item List or Inventory...
                        </option>
                        {stockItemList.map((it) => (
                          <option key={it.id} value={it.id}>
                            [Item List] {it.sku} — {it.name} ({it.department})
                          </option>
                        ))}
                        {filteredInventory.map((it) => (
                          <option key={it.id} value={it.id}>
                            [Stock] {it.sku} — {it.name} ({it.location})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-2.5 items-end">
                      <div>
                        <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                          SKU
                        </label>
                        <input
                          type="text"
                          value={lineSku}
                          onChange={(e) => setLineSku(e.target.value)}
                          className="w-full border border-stone-300 bg-white rounded px-2.5 py-2 text-sm"
                        />
                      </div>
                      <div className="lg:col-span-2">
                        <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                          Item Name
                        </label>
                        <input
                          type="text"
                          value={lineName}
                          onChange={(e) => setLineName(e.target.value)}
                          className="w-full border border-stone-300 bg-white rounded px-2.5 py-2 text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                          Department
                        </label>
                        <select
                          value={lineDepartment}
                          onChange={(e) =>
                            setLineDepartment(
                              e.target.value as InventoryItem['department']
                            )
                          }
                          className="w-full border border-stone-300 bg-white rounded px-2 py-2 text-sm"
                        >
                          <option value="Kitchen">Kitchen</option>
                          <option value="Bar">Bar</option>
                          <option value="Housekeeping">Housekeeping</option>
                          <option value="Maintenance">Maintenance</option>
                        </select>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <div>
                          <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                            Qty (+)
                          </label>
                          <input
                            type="number"
                            value={lineQty}
                            onChange={(e) => setLineQty(e.target.value)}
                            className="w-full border border-stone-300 bg-white rounded px-2 py-2 text-sm"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                            Unit
                          </label>
                          <input
                            type="text"
                            value={lineUnitLabel}
                            onChange={(e) => setLineUnitLabel(e.target.value)}
                            className="w-full border border-stone-300 bg-white rounded px-2 py-2 text-sm"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                          Unit Price (NGN)
                        </label>
                        <input
                          type="number"
                          value={lineUnitPriceNGN}
                          onChange={(e) => setLineUnitPriceNGN(e.target.value)}
                          className="w-full border border-stone-300 bg-white rounded px-2.5 py-2 text-sm"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={handleAddDraftInvoiceItem}
                        className="bg-stone-800 hover:bg-stone-900 text-white text-xs font-semibold uppercase tracking-wider px-3 py-2.5 rounded transition cursor-pointer"
                      >
                        + Add Item
                      </button>
                    </div>

                    <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-stone-100 text-stone-700 uppercase tracking-wider">
                            <th className="py-2 px-3">SKU</th>
                            <th className="py-2 px-3">Item</th>
                            <th className="py-2 px-3">Stock Raise (+)</th>
                            <th className="py-2 px-3">Unit Price</th>
                            <th className="py-2 px-3">Line Total ({currency})</th>
                            <th className="py-2 px-3 text-right">Remove</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-stone-100">
                          {draftInvoiceItems.map((it) => (
                            <tr key={it.id}>
                              <td className="py-2 px-3 font-mono">{it.sku}</td>
                              <td className="py-2 px-3 font-medium">
                                {it.name} ({it.department} &bull; {it.location})
                              </td>
                              <td className="py-2 px-3 font-semibold text-emerald-700">
                                +{it.quantity} {it.unitLabel}
                              </td>
                              <td className="py-2 px-3">
                                {formatMoneyFromNGN(it.unitPriceNGN, currency)}
                              </td>
                              <td className="py-2 px-3 font-bold text-[#dfa974]">
                                {formatMoneyFromNGN(
                                  it.quantity * it.unitPriceNGN,
                                  currency
                                )}
                              </td>
                              <td className="py-2 px-3 text-right">
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleRemoveDraftInvoiceItem(it.id)
                                  }
                                  className="text-rose-600 hover:underline font-semibold cursor-pointer"
                                >
                                  Remove
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                      <div className="text-sm font-bold text-stone-900">
                        Supplier Invoice Total ({currency}):{' '}
                        <span className="text-lg text-[#dfa974]">
                          {formatMoneyFromNGN(draftInvoiceTotalNGN, currency)}
                        </span>
                      </div>

                      <button
                        type="submit"
                        className="bg-[#dfa974] hover:bg-[#c9925c] text-white text-xs font-semibold uppercase tracking-wider px-5 py-2.5 rounded transition cursor-pointer"
                      >
                        Save Invoice &amp; Add Stock
                      </button>
                    </div>
                  </form>

                  <div className="overflow-x-auto border border-stone-200 rounded-lg">
                    <table className="w-full text-left border-collapse text-sm">
                      <thead>
                        <tr className="bg-stone-100 text-stone-700 text-xs uppercase tracking-wider">
                          <th className="py-3 px-4">Invoice #</th>
                          <th className="py-3 px-4">Supplier &amp; Location</th>
                          <th className="py-3 px-4">Items (Stock Raised)</th>
                          <th className="py-3 px-4">
                            Total / Balance ({currency})
                          </th>
                          <th className="py-3 px-4">Payment Status</th>
                          <th className="py-3 px-4 text-right">
                            Expense Payment
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-100">
                        {filteredPurchaseInvoices.map((inv) => {
                          const { balanceNGN } = getInvoicePaidAndBalance(inv);
                          return (
                            <tr key={inv.id} className="hover:bg-stone-50">
                              <td className="py-2.5 px-4 font-mono text-xs font-semibold">
                                {inv.invoiceNumber}
                              </td>
                              <td className="py-2.5 px-4 text-xs">
                                <p className="font-semibold text-stone-900">
                                  {inv.supplierName}
                                </p>
                                <p className="text-stone-500">
                                  {inv.location} &bull; Due {inv.dueDate}
                                </p>
                              </td>
                              <td className="py-2.5 px-4 text-xs">
                                {inv.items
                                  .map(
                                    (it) =>
                                      `+${it.quantity} ${it.unitLabel} ${it.name}`
                                  )
                                  .join(', ')}
                              </td>
                              <td className="py-2.5 px-4 text-xs">
                                <p className="font-bold text-[#dfa974]">
                                  {formatMoneyFromNGN(inv.amountNGN, currency)}
                                </p>
                                <p className="text-stone-500">
                                  Bal: {formatMoneyFromNGN(balanceNGN, currency)}
                                </p>
                              </td>
                              <td className="py-2.5 px-4 text-xs font-bold">
                                <span
                                  className={
                                    inv.status === 'PAID'
                                      ? 'text-emerald-700'
                                      : inv.status === 'PARTIAL'
                                      ? 'text-amber-700'
                                      : 'text-rose-700'
                                  }
                                >
                                  {inv.status}
                                </span>
                              </td>
                              <td className="py-2.5 px-4 text-right">
                                {inv.status === 'PAID' || balanceNGN <= 0 ? (
                                  <span className="text-xs font-semibold text-emerald-700">
                                    Settled ({inv.expenseRecordedRef || 'PAID'})
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleRecordSupplierExpensePayment(inv)
                                    }
                                    className="bg-[#19191a] hover:bg-stone-800 text-white text-xs font-semibold px-3 py-1.5 rounded transition cursor-pointer"
                                  >
                                    Settle Balance (
                                    {formatMoneyFromNGN(balanceNGN, currency)})
                                  </button>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {purchaseSubTab === 'payments' && (
                <div className="space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-stone-600 bg-[#f9f8f6] border border-stone-200 rounded-lg px-4 py-2.5">
                    <span>
                      Supplier invoice payments record{' '}
                      <strong>full or partial purchase expenses</strong> without
                      deducting inventory stock.
                    </span>
                    <span className="font-bold text-stone-900">
                      Total Purchase Expenses ({currency}):{' '}
                      <span className="text-[#dfa974]">
                        {formatMoneyFromNGN(totalExpensePaidNGN, currency)}
                      </span>
                    </span>
                  </div>

                  <form
                    onSubmit={handleRecordSupplierPayment}
                    className="bg-[#f9f8f6] border border-stone-200 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end"
                  >
                    <div>
                      <label className="block text-xs font-semibold text-stone-600 mb-1">
                        Supplier Invoice #
                      </label>
                      <input
                        type="text"
                        value={payInvoiceNumber}
                        onChange={(e) => {
                          const val = e.target.value;
                          setPayInvoiceNumber(val);
                          const match = purchaseInvoices.find(
                            (inv) =>
                              inv.invoiceNumber.trim().toUpperCase() ===
                              val.trim().toUpperCase()
                          );
                          if (match) {
                            const { balanceNGN } =
                              getInvoicePaidAndBalance(match);
                            setPayAmountNGN(String(balanceNGN));
                            if (match.supplierId) {
                              setPaySupplierId(match.supplierId);
                            }
                          }
                        }}
                        className="w-full border border-stone-300 bg-white rounded px-2.5 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-stone-600 mb-1">
                        Supplier
                      </label>
                      <select
                        value={paySupplierId}
                        onChange={(e) => setPaySupplierId(e.target.value)}
                        className="w-full border border-stone-300 bg-white rounded px-2.5 py-2 text-sm"
                      >
                        {suppliers.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-stone-600 mb-1">
                        Method
                      </label>
                      <select
                        value={payMethod}
                        onChange={(e) =>
                          setPayMethod(
                            e.target.value as SupplierPaymentRecord['method']
                          )
                        }
                        className="w-full border border-stone-300 bg-white rounded px-2.5 py-2 text-sm"
                      >
                        <option value="Bank Transfer">Bank Transfer</option>
                        <option value="Paystack">Paystack</option>
                        <option value="Flutterwave">Flutterwave</option>
                        <option value="Stripe">Stripe</option>
                        <option value="Cash">Cash</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-stone-600 mb-1">
                        Expense Amount (NGN)
                      </label>
                      <input
                        type="number"
                        value={payAmountNGN}
                        onChange={(e) => setPayAmountNGN(e.target.value)}
                        className="w-full border border-stone-300 bg-white rounded px-2.5 py-2 text-sm"
                        required
                      />
                    </div>
                    <button
                      type="submit"
                      className="bg-[#dfa974] hover:bg-[#c9925c] text-white text-xs font-semibold uppercase tracking-wider px-4 py-2.5 rounded transition cursor-pointer"
                    >
                      Record Expense
                    </button>
                  </form>

                  <div className="overflow-x-auto border border-stone-200 rounded-lg">
                    <table className="w-full text-left border-collapse text-sm">
                      <thead>
                        <tr className="bg-stone-100 text-stone-700 text-xs uppercase tracking-wider">
                          <th className="py-3 px-4">Expense Ref</th>
                          <th className="py-3 px-4">Invoice #</th>
                          <th className="py-3 px-4">Supplier</th>
                          <th className="py-3 px-4">Method</th>
                          <th className="py-3 px-4">Expense ({currency})</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-100">
                        {filteredSupplierPayments.map((p) => (
                          <tr key={p.id} className="hover:bg-stone-50">
                            <td className="py-2.5 px-4 font-mono text-xs font-semibold">
                              {p.paymentRef}
                            </td>
                            <td className="py-2.5 px-4 font-mono text-xs">
                              {p.invoiceNumber}
                            </td>
                            <td className="py-2.5 px-4 font-medium">
                              {p.supplierName}
                            </td>
                            <td className="py-2.5 px-4 text-xs">{p.method}</td>
                            <td className="py-2.5 px-4 font-bold text-[#dfa974]">
                              {formatMoneyFromNGN(p.amountNGN, currency)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {purchaseSubTab === 'returns' && (
                <div className="space-y-4">
                  <form
                    onSubmit={handleCreatePurchaseReturn}
                    className="bg-[#f9f8f6] border border-stone-200 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3 items-end"
                  >
                    <div>
                      <label className="block text-xs font-semibold text-stone-600 mb-1">
                        PO #
                      </label>
                      <input
                        type="text"
                        value={retPoNumber}
                        onChange={(e) => setRetPoNumber(e.target.value)}
                        className="w-full border border-stone-300 bg-white rounded px-2.5 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-stone-600 mb-1">
                        Supplier
                      </label>
                      <select
                        value={retSupplierId}
                        onChange={(e) => setRetSupplierId(e.target.value)}
                        className="w-full border border-stone-300 bg-white rounded px-2.5 py-2 text-sm"
                      >
                        {suppliers.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-stone-600 mb-1">
                        Location
                      </label>
                      <select
                        value={retLocation}
                        disabled={!hasAllLocationAccess}
                        onChange={(e) =>
                          setRetLocation(e.target.value as LocationName)
                        }
                        className="w-full border border-stone-300 disabled:bg-stone-100 bg-white rounded px-2.5 py-2 text-sm"
                      >
                        {ABMATO_LOCATIONS.filter((l) =>
                          allowedBranchLocations.includes(l.id)
                        ).map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-stone-600 mb-1">
                        Returned Items
                      </label>
                      <input
                        type="text"
                        value={retItemsSummary}
                        onChange={(e) => setRetItemsSummary(e.target.value)}
                        className="w-full border border-stone-300 bg-white rounded px-2.5 py-2 text-sm"
                        required
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-xs font-semibold text-stone-600 mb-1">
                          NGN
                        </label>
                        <input
                          type="number"
                          value={retRefundNGN}
                          onChange={(e) => setRetRefundNGN(e.target.value)}
                          className="w-full border border-stone-300 bg-white rounded px-2 py-2 text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-stone-600 mb-1">
                          Reason
                        </label>
                        <input
                          type="text"
                          value={retReason}
                          onChange={(e) => setRetReason(e.target.value)}
                          className="w-full border border-stone-300 bg-white rounded px-2 py-2 text-sm"
                        />
                      </div>
                    </div>
                    <label className="flex items-center gap-2 text-xs font-semibold text-stone-700 pb-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={retAdjustStock}
                        onChange={(e) => setRetAdjustStock(e.target.checked)}
                        className="h-4 w-4 accent-[#dfa974]"
                      />
                      <span>Adjust Stock</span>
                    </label>
                    <button
                      type="submit"
                      className="bg-[#19191a] hover:bg-stone-800 text-white text-xs font-semibold uppercase tracking-wider px-4 py-2.5 rounded transition cursor-pointer"
                    >
                      Log Return
                    </button>
                  </form>

                  <div className="overflow-x-auto border border-stone-200 rounded-lg">
                    <table className="w-full text-left border-collapse text-sm">
                      <thead>
                        <tr className="bg-stone-100 text-stone-700 text-xs uppercase tracking-wider">
                          <th className="py-3 px-4">Return #</th>
                          <th className="py-3 px-4">PO #</th>
                          <th className="py-3 px-4">Supplier</th>
                          <th className="py-3 px-4">Location &amp; Items</th>
                          <th className="py-3 px-4">Refund ({currency})</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-100">
                        {filteredPurchaseReturns.map((r) => (
                          <tr key={r.id} className="hover:bg-stone-50">
                            <td className="py-2.5 px-4 font-mono text-xs font-semibold">
                              {r.returnNumber}
                            </td>
                            <td className="py-2.5 px-4 font-mono text-xs">
                              {r.poNumber}
                            </td>
                            <td className="py-2.5 px-4 font-medium">
                              {r.supplierName}
                            </td>
                            <td className="py-2.5 px-4 text-xs">
                              <strong>{r.location}</strong> &mdash;{' '}
                              {r.itemsSummary} ({r.reason})
                              {r.stockAdjusted ? ' • Stock Synced' : ''}
                            </td>
                            <td className="py-2.5 px-4 font-bold text-[#dfa974]">
                              {formatMoneyFromNGN(r.refundAmountNGN, currency)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {purchaseSubTab === 'credit-notes' && (
                <div className="space-y-4">
                  <form
                    onSubmit={handleCreateCreditNote}
                    className="bg-[#f9f8f6] border border-stone-200 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end"
                  >
                    <div>
                      <label className="block text-xs font-semibold text-stone-600 mb-1">
                        Return #
                      </label>
                      <input
                        type="text"
                        value={cnReturnNumber}
                        onChange={(e) => setCnReturnNumber(e.target.value)}
                        className="w-full border border-stone-300 bg-white rounded px-2.5 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-stone-600 mb-1">
                        Supplier
                      </label>
                      <select
                        value={cnSupplierId}
                        onChange={(e) => setCnSupplierId(e.target.value)}
                        className="w-full border border-stone-300 bg-white rounded px-2.5 py-2 text-sm"
                      >
                        {suppliers.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-stone-600 mb-1">
                        Credit Amount (NGN)
                      </label>
                      <input
                        type="number"
                        value={cnAmountNGN}
                        onChange={(e) => setCnAmountNGN(e.target.value)}
                        className="w-full border border-stone-300 bg-white rounded px-2.5 py-2 text-sm"
                        required
                      />
                    </div>
                    <button
                      type="submit"
                      className="bg-[#dfa974] hover:bg-[#c9925c] text-white text-xs font-semibold uppercase tracking-wider px-4 py-2.5 rounded transition cursor-pointer"
                    >
                      Issue Credit Note
                    </button>
                  </form>

                  <div className="overflow-x-auto border border-stone-200 rounded-lg">
                    <table className="w-full text-left border-collapse text-sm">
                      <thead>
                        <tr className="bg-stone-100 text-stone-700 text-xs uppercase tracking-wider">
                          <th className="py-3 px-4">Credit Note #</th>
                          <th className="py-3 px-4">Return #</th>
                          <th className="py-3 px-4">Supplier</th>
                          <th className="py-3 px-4">Amount ({currency})</th>
                          <th className="py-3 px-4">Status</th>
                          <th className="py-3 px-4 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-100">
                        {filteredCreditNotes.map((cn) => (
                          <tr key={cn.id} className="hover:bg-stone-50">
                            <td className="py-2.5 px-4 font-mono text-xs font-semibold">
                              {cn.creditNoteNumber}
                            </td>
                            <td className="py-2.5 px-4 font-mono text-xs">
                              {cn.returnNumber}
                            </td>
                            <td className="py-2.5 px-4 font-medium">
                              {cn.supplierName}
                            </td>
                            <td className="py-2.5 px-4 font-bold text-[#dfa974]">
                              {formatMoneyFromNGN(cn.amountNGN, currency)}
                            </td>
                            <td className="py-2.5 px-4 text-xs font-bold">
                              {cn.status}
                            </td>
                            <td className="py-2.5 px-4 text-right">
                              <button
                                type="button"
                                onClick={() =>
                                  handleToggleCreditNoteStatus(cn.id)
                                }
                                className="text-xs font-semibold text-[#dfa974] hover:underline cursor-pointer"
                              >
                                {cn.status === 'OPEN'
                                  ? 'Apply to Invoice'
                                  : 'Reopen'}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </section>
          )}

          {/* Page 8: Create Staff Account */}
          {effectivePage === 'staff' && isPagePermitted('staff') && (
            <section className="bg-white border border-stone-200 rounded-xl p-5 space-y-5 shadow-xs">
              <h2 className="font-serif text-lg font-bold text-stone-900">
                Create Staff Account (Receptionist &amp; All Roles)
              </h2>
              <form onSubmit={handleCreateStaffUser} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <input
                    type="text"
                    value={newStaffName}
                    onChange={(e) => setNewStaffName(e.target.value)}
                    placeholder="Full Name"
                    className="border border-stone-300 rounded px-3 py-2 text-sm"
                    required
                  />
                  <input
                    type="email"
                    value={newStaffEmail}
                    onChange={(e) => setNewStaffEmail(e.target.value)}
                    placeholder="Email Address"
                    className="border border-stone-300 rounded px-3 py-2 text-sm"
                    required
                  />
                  <input
                    type="password"
                    value={newStaffPassword}
                    onChange={(e) => setNewStaffPassword(e.target.value)}
                    placeholder="Password (min 6 chars)"
                    className="border border-stone-300 rounded px-3 py-2 text-sm"
                    required
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={newStaffRole}
                      onChange={(e) =>
                        setNewStaffRole(e.target.value as StaffRole)
                      }
                      className="border border-stone-300 rounded px-2.5 py-2 text-sm"
                    >
                      {STAFF_ROLES.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                    <select
                      value={newStaffLocation}
                      onChange={(e) =>
                        setNewStaffLocation(
                          e.target.value as LocationName | 'ALL'
                        )
                      }
                      className="border border-stone-300 rounded px-2.5 py-2 text-sm"
                    >
                      <option value="ALL">ALL Locations</option>
                      <option value="Abuja">Abuja</option>
                      <option value="Lagos">Lagos</option>
                      <option value="Ogbomoso">Ogbomoso</option>
                    </select>
                  </div>
                </div>
                <button
                  type="submit"
                  className="bg-[#dfa974] hover:bg-[#c9925c] text-white text-xs font-semibold uppercase tracking-wider px-5 py-2.5 rounded transition cursor-pointer"
                >
                  Create Staff User
                </button>
              </form>

              {staffMessage && (
                <p className="text-xs font-medium text-stone-800 bg-stone-50 border border-stone-200 rounded p-2.5">
                  {staffMessage}
                </p>
              )}

              {editingStaffId && (
                <form
                  onSubmit={handleSaveEditedStaff}
                  className="bg-[#f9f8f6] border border-stone-200 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end"
                >
                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">
                      Full Name
                    </label>
                    <input
                      type="text"
                      value={editStaffName}
                      onChange={(e) => setEditStaffName(e.target.value)}
                      className="w-full border border-stone-300 bg-white rounded px-2.5 py-2 text-sm"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">
                      Email
                    </label>
                    <input
                      type="email"
                      value={editStaffEmail}
                      onChange={(e) => setEditStaffEmail(e.target.value)}
                      className="w-full border border-stone-300 bg-white rounded px-2.5 py-2 text-sm"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">
                      Role
                    </label>
                    <select
                      value={editStaffRole}
                      onChange={(e) =>
                        setEditStaffRole(e.target.value as StaffRole)
                      }
                      className="w-full border border-stone-300 bg-white rounded px-2.5 py-2 text-sm"
                    >
                      {STAFF_ROLES.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">
                      Location
                    </label>
                    <select
                      value={editStaffLocation}
                      onChange={(e) =>
                        setEditStaffLocation(
                          e.target.value as LocationName | 'ALL'
                        )
                      }
                      className="w-full border border-stone-300 bg-white rounded px-2.5 py-2 text-sm"
                    >
                      <option value="ALL">ALL Locations</option>
                      <option value="Abuja">Abuja</option>
                      <option value="Lagos">Lagos</option>
                      <option value="Ogbomoso">Ogbomoso</option>
                    </select>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="submit"
                      className="bg-[#19191a] text-white text-xs font-semibold px-3 py-2 rounded cursor-pointer"
                    >
                      Save Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingStaffId(null)}
                      className="border border-stone-300 bg-white text-stone-700 text-xs font-semibold px-3 py-2 rounded cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}

              {passwordTargetId && (
                <form
                  onSubmit={handleChangeStaffPassword}
                  className="bg-amber-50/70 border border-amber-200 rounded-lg p-4 flex flex-col sm:flex-row sm:items-end gap-3"
                >
                  <div className="flex-1">
                    <label className="block text-xs font-semibold text-stone-700 mb-1">
                      New Password (min 6 chars)
                    </label>
                    <input
                      type="password"
                      value={newPasswordInput}
                      onChange={(e) => setNewPasswordInput(e.target.value)}
                      className="w-full border border-stone-300 bg-white rounded px-3 py-2 text-sm"
                      required
                    />
                  </div>
                  <button
                    type="submit"
                    className="bg-[#dfa974] hover:bg-[#c9925c] text-white text-xs font-semibold uppercase tracking-wider px-4 py-2.5 rounded transition cursor-pointer"
                  >
                    Update Password
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPasswordTargetId(null);
                      setNewPasswordInput('');
                    }}
                    className="border border-stone-300 bg-white text-stone-700 text-xs font-semibold px-4 py-2.5 rounded cursor-pointer"
                  >
                    Cancel
                  </button>
                </form>
              )}

              <div className="overflow-x-auto border border-stone-200 rounded-lg">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="bg-stone-100 text-stone-700 text-xs uppercase tracking-wider">
                      <th className="py-3 px-4">Staff Member</th>
                      <th className="py-3 px-4">Role &amp; Location</th>
                      <th className="py-3 px-4">Account Status</th>
                      <th className="py-3 px-4 text-right">Privileges</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {staffUsers.map((u) => (
                      <tr key={u.id} className="hover:bg-stone-50">
                        <td className="py-2.5 px-4">
                          <p className="font-semibold text-stone-900">
                            {u.fullName}
                          </p>
                          <p className="text-xs text-stone-500">{u.email}</p>
                        </td>
                        <td className="py-2.5 px-4 text-xs font-semibold">
                          {u.role} &bull; {u.location}
                        </td>
                        <td className="py-2.5 px-4">
                          <span
                            className={`inline-block text-[11px] font-bold px-2.5 py-0.5 rounded ${
                              u.isActive !== false
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-rose-100 text-rose-800'
                            }`}
                          >
                            {u.isActive !== false ? 'ACTIVE' : 'DEACTIVATED'}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right whitespace-nowrap space-x-2">
                          <button
                            type="button"
                            onClick={() => handleStartEditStaff(u)}
                            className="text-xs font-semibold text-stone-800 hover:underline cursor-pointer"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleStaffActive(u)}
                            className="text-xs font-semibold text-amber-700 hover:underline cursor-pointer"
                          >
                            {u.isActive !== false ? 'Deactivate' : 'Activate'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setPasswordTargetId(u.id);
                              setNewPasswordInput('');
                            }}
                            className="text-xs font-semibold text-sky-700 hover:underline cursor-pointer"
                          >
                            Change Password
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteStaffUser(u)}
                            className="text-xs font-semibold text-rose-600 hover:underline cursor-pointer"
                          >
                            Delete
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Page 9: Internal Messages */}
          {effectivePage === 'messages' && isPagePermitted('messages') && (
            <section className="bg-white border border-stone-200 rounded-xl p-5 space-y-5 shadow-xs">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div>
                  <h2 className="font-serif text-xl font-bold text-stone-900">
                    Internal Messages ({filteredInternalMessages.length})
                  </h2>
                  <p className="text-xs text-stone-500">
                    Send direct messages to a specific staff user or broadcast to
                    ALL_STAFF across Abuja, Lagos, and Ogbomoso.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={chatUserFilter}
                    onChange={(e) => setChatUserFilter(e.target.value)}
                    className="border border-stone-300 bg-white rounded px-3 py-1.5 text-xs font-semibold text-stone-800"
                  >
                    <option value="all">All Users &amp; Broadcasts</option>
                    {staffUsers.map((u) => (
                      <option key={u.id} value={u.email}>
                        {u.fullName} ({u.email})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <form
                onSubmit={handleSendInternalMessage}
                className="bg-[#f9f8f6] border border-stone-200 rounded-lg p-4 space-y-3"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">
                      Recipient User
                    </label>
                    <select
                      value={msgRecipient}
                      onChange={(e) => setMsgRecipient(e.target.value)}
                      className="w-full border border-stone-300 bg-white rounded px-2.5 py-2 text-sm"
                    >
                      <option value="ALL_STAFF">ALL_STAFF (Broadcast)</option>
                      {staffUsers.map((u) => (
                        <option key={u.id} value={u.email}>
                          {u.fullName} ({u.email} • {u.role})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">
                      Location Channel
                    </label>
                    <select
                      value={msgLocation}
                      disabled={!hasAllLocationAccess}
                      onChange={(e) =>
                        setMsgLocation(e.target.value as LocationName | 'ALL')
                      }
                      className="w-full border border-stone-300 disabled:bg-stone-100 bg-white rounded px-2.5 py-2 text-sm"
                    >
                      {hasAllLocationAccess && (
                        <option value="ALL">ALL Locations</option>
                      )}
                      {allowedBranchLocations.map((loc) => (
                        <option key={loc} value={loc}>
                          {loc}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="lg:col-span-2">
                    <label className="block text-xs font-semibold text-stone-600 mb-1">
                      Subject
                    </label>
                    <input
                      type="text"
                      value={msgSubject}
                      onChange={(e) => setMsgSubject(e.target.value)}
                      className="w-full border border-stone-300 bg-white rounded px-3 py-2 text-sm"
                    />
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-end">
                  <div className="flex-1">
                    <label className="block text-xs font-semibold text-stone-600 mb-1">
                      Message
                    </label>
                    <input
                      type="text"
                      value={msgBody}
                      onChange={(e) => setMsgBody(e.target.value)}
                      className="w-full border border-stone-300 bg-white rounded px-3 py-2 text-sm"
                      required
                    />
                  </div>

                  <button
                    type="submit"
                    className="bg-[#dfa974] hover:bg-[#c9925c] text-white text-xs font-semibold uppercase tracking-wider px-5 py-2.5 rounded transition cursor-pointer"
                  >
                    Send Message
                  </button>
                </div>
              </form>

              {msgStatus && (
                <p className="text-xs font-medium text-stone-800 bg-stone-50 border border-stone-200 rounded-lg p-2.5">
                  {msgStatus}
                </p>
              )}

              <div className="space-y-2.5 max-h-[26rem] overflow-y-auto">
                {filteredInternalMessages.length === 0 ? (
                  <div className="p-8 text-center text-sm text-stone-500 border border-stone-200 rounded-lg">
                    No internal messages yet. Send a message above to start a
                    conversation.
                  </div>
                ) : (
                  filteredInternalMessages.map((m) => {
                    const isMine = m.senderEmail === activeStaff.email;
                    return (
                      <div
                        key={m.id}
                        className={`border rounded-lg p-3.5 text-sm space-y-1 ${
                          isMine
                            ? 'bg-amber-50/50 border-[#dfa974]/60'
                            : 'bg-white border-stone-200'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-bold text-stone-900">
                            {m.senderName} ({m.senderEmail}) &rarr;{' '}
                            <span className="text-[#dfa974]">
                              {m.recipientEmail}
                            </span>
                          </span>
                          <span className="text-stone-500 font-mono">
                            {m.location} &bull;{' '}
                            {m.createdAt.replace('T', ' ').slice(0, 19)}
                          </span>
                        </div>
                        <p className="text-xs font-semibold text-stone-700">
                          {m.subject}
                        </p>
                        <p className="text-stone-900">{m.body}</p>
                      </div>
                    );
                  })
                )}
              </div>
            </section>
          )}

          {/* Page 10: User Permission Levels (Super Admin Configuration) — Strictly SUPER_ADMIN only */}
          {effectivePage === 'permissions' &&
            activeStaff.role === 'SUPER_ADMIN' && (
              <section className="bg-white border border-stone-200 rounded-xl p-5 space-y-4 shadow-xs">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h2 className="font-serif text-lg font-bold text-stone-900">
                      User Permission Levels (Super Admin Configuration)
                    </h2>
                    <p className="text-xs text-stone-500">
                      Select which sidebar pages show up for each role and
                      configure action permissions including EDIT_UNIT_PRICE,
                      EDIT_ROOM_PRICE, EDIT_DISCOUNT, and MANAGE_MENU_CHART.
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {CONFIGURABLE_STAFF_ROLES.map((role) => {
                      const active = selectedConfigRole === role;
                      return (
                        <button
                          key={role}
                          type="button"
                          onClick={() => handleSelectConfigRole(role)}
                          className={`px-3 py-1.5 rounded-full text-xs font-semibold transition cursor-pointer ${
                            active
                              ? 'bg-[#19191a] text-white'
                              : 'bg-stone-100 text-stone-700 hover:bg-stone-200'
                          }`}
                        >
                          {role}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <form onSubmit={handleSaveRolePermissions} className="space-y-4">
                  <div className="space-y-2">
                    <p className="text-xs font-bold uppercase tracking-wider text-stone-700">
                      Sidebar Pages for {selectedConfigRole}
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      {ADMIN_PAGE_DEFINITIONS.filter(
                        (pageItem) => Boolean(pageItem.permission)
                      ).map((pageItem) => {
                        const perm = pageItem.permission as RbacPermission;
                        const checked = draftPermissions.includes(perm);
                        return (
                          <label
                            key={perm}
                            className="flex items-center justify-between gap-3 border border-stone-200 rounded-lg px-3.5 py-2.5 text-xs font-semibold text-stone-800 bg-amber-50/40 cursor-pointer hover:border-[#dfa974]"
                          >
                            <span>{pageItem.title}</span>
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => handleToggleDraftPermission(perm)}
                              className="h-4 w-4 accent-[#dfa974] cursor-pointer"
                            />
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <p className="text-xs font-bold uppercase tracking-wider text-stone-700">
                      Action Permissions for {selectedConfigRole}
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      {ALL_RBAC_PERMISSIONS.map((perm) => {
                        const checked = draftPermissions.includes(perm);
                        return (
                          <label
                            key={perm}
                            className="flex items-center justify-between gap-3 border border-stone-200 rounded-lg px-3.5 py-2.5 text-xs font-semibold text-stone-800 bg-[#f9f8f6] cursor-pointer hover:border-[#dfa974]"
                          >
                            <span className="font-mono">{perm}</span>
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                handleToggleDraftPermission(perm)
                              }
                              className="h-4 w-4 accent-[#dfa974] cursor-pointer"
                            />
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="submit"
                      className="bg-[#dfa974] hover:bg-[#c9925c] text-white text-xs font-semibold uppercase tracking-wider px-5 py-2.5 rounded transition cursor-pointer"
                    >
                      Save {selectedConfigRole} Permissions
                    </button>
                    <span className="text-xs text-stone-500">
                      Selected {selectedConfigRole} permissions:{' '}
                      {draftPermissions.length}
                    </span>
                  </div>
                </form>

                {permissionMessage && (
                  <p className="text-xs font-medium text-stone-800 bg-stone-50 border border-stone-200 rounded p-2.5">
                    {permissionMessage}
                  </p>
                )}

                <div className="pt-2 border-t border-stone-100 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                  {CONFIGURABLE_STAFF_ROLES.map((role) => (
                    <div
                      key={role}
                      className="border border-stone-200 rounded-lg p-3 bg-stone-50/70"
                    >
                      <p className="font-bold text-stone-900 mb-1">{role}</p>
                      <p className="text-stone-600">
                        {(roleMatrix[role] ?? []).length > 0
                          ? (roleMatrix[role] ?? []).join(', ')
                          : 'No permissions assigned'}
                      </p>
                    </div>
                  ))}
                </div>
              </section>
            )}
        </main>
      </div>

      {/* Draggable Guest Folio & Check-In/Out Handover Popup Modal */}
      {selectedBooking && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4 overflow-y-auto">
          <div
            style={{
              transform: `translate3d(${folioOffset.x}px, ${folioOffset.y}px, 0)`,
            }}
            className="bg-white rounded-xl max-w-2xl w-full shadow-2xl border border-stone-200 overflow-hidden my-8"
          >
            <div
              onPointerDown={handleFolioPointerDown}
              title="Drag header to move popup"
              className={`bg-[#19191a] text-white px-6 py-4 flex items-center justify-between select-none touch-none ${
                isFolioDragging ? 'cursor-grabbing' : 'cursor-grab'
              }`}
            >
              <div>
                <p className="text-[11px] uppercase tracking-[0.2em] text-[#dfa974] font-bold">
                  Guest Folio &amp; Handover &bull; Drag Header to Move
                </p>
                <h3 className="font-serif text-lg font-bold">
                  {selectedBooking.bookingReference} &bull;{' '}
                  {selectedBooking.guest.fullName}
                </h3>
              </div>
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => setSelectedBooking(null)}
                className="text-stone-300 hover:text-white text-2xl leading-none cursor-pointer"
              >
                &times;
              </button>
            </div>
            <div className="p-6 space-y-4 text-sm">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-[#f9f8f6] border border-stone-200 rounded-lg p-4 text-xs">
                <p>
                  <strong>Property:</strong> {selectedBooking.unit.name} (
                  {selectedBooking.unit.location} &bull;{' '}
                  {selectedBooking.unit.unitCode})
                </p>
                <p>
                  <strong>Status:</strong> {selectedBooking.status}
                </p>
                <p>
                  <strong>Guest Contact:</strong> {selectedBooking.guest.email}{' '}
                  &bull; {selectedBooking.guest.phone}
                </p>
                <p>
                  <strong>Stay Dates:</strong> {selectedBooking.quote.checkIn} to{' '}
                  {selectedBooking.quote.checkOut} ({selectedBooking.quote.nights}{' '}
                  nights, {selectedBooking.quote.guests} guests)
                </p>
              </div>

              {/* Service Handover Section */}
              <div className="border border-stone-200 rounded-lg p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-bold uppercase tracking-wider text-stone-800">
                    Room Service, Bar &amp; Kitchen Handover (
                    {folioServiceRequests.length})
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setBillServiceToStay((prev) => !prev)}
                      className={`text-[11px] font-bold px-2.5 py-0.5 rounded transition cursor-pointer ${
                        billServiceToStay
                          ? 'bg-stone-900 text-white'
                          : 'bg-emerald-100 text-emerald-800'
                      }`}
                    >
                      {billServiceToStay
                        ? 'Billed to Stay'
                        : 'Complimentary'}
                    </button>
                    <span
                      className={`text-[11px] font-bold px-2 py-0.5 rounded ${
                        openFolioTicketsCount > 0
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-emerald-100 text-emerald-800'
                      }`}
                    >
                      {openFolioTicketsCount > 0
                        ? `${openFolioTicketsCount} Open Ticket(s)`
                        : 'All Tickets Delivered'}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 text-[11px] bg-[#f9f8f6] border border-stone-200 rounded p-2">
                  <div>
                    <span className="text-stone-500">Room Service: </span>
                    <strong className="text-stone-900">
                      {formatMoneyFromNGN(
                        folioDeptTotalsNGN['Room Service'],
                        currency
                      )}
                    </strong>
                  </div>
                  <div>
                    <span className="text-stone-500">Bar: </span>
                    <strong className="text-stone-900">
                      {formatMoneyFromNGN(folioDeptTotalsNGN.Bar, currency)}
                    </strong>
                  </div>
                  <div>
                    <span className="text-stone-500">Kitchen: </span>
                    <strong className="text-stone-900">
                      {formatMoneyFromNGN(folioDeptTotalsNGN.Kitchen, currency)}
                    </strong>
                  </div>
                </div>

                {folioServiceRequests.length === 0 ? (
                  <p className="text-xs text-stone-500">
                    No Room Service, Bar, or Kitchen tickets recorded for this
                    guest/unit yet.
                  </p>
                ) : (
                  <div className="divide-y divide-stone-100 text-xs">
                    {folioServiceRequests.map((srv) => {
                      const isPaidUpfront =
                        srv.paymentMode === 'PAID_UPFRONT' ||
                        srv.billedToGuestBill === false;
                      return (
                        <div
                          key={srv.requestId}
                          className="py-2 flex flex-wrap items-center justify-between gap-2"
                        >
                          <div>
                            <span className="font-mono font-bold">
                              {srv.requestId}
                            </span>{' '}
                            &bull; <strong>{srv.department}</strong>:{' '}
                            {srv.itemsSummary}{' '}
                            <span className="text-stone-500">
                              ({srv.roomOrApartment})
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                                isPaidUpfront
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-amber-100 text-amber-900'
                              }`}
                            >
                              {isPaidUpfront
                                ? 'PAID UPFRONT'
                                : 'ON GUEST BILL'}
                            </span>
                            <span className="font-bold text-[#dfa974]">
                              {srv.estimatedTotalNGN === 0
                                ? 'Complimentary'
                                : formatMoneyFromNGN(
                                    srv.estimatedTotalNGN,
                                    currency
                                  )}
                            </span>
                            <span className="font-semibold text-stone-700">
                              [{srv.status}]
                            </span>
                            {srv.status !== 'DELIVERED' && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleServiceStatusChange(
                                    srv.requestId,
                                    'DELIVERED'
                                  )
                                }
                                className="text-emerald-700 hover:underline font-semibold cursor-pointer"
                              >
                                Deliver
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="border-t border-stone-200 pt-3 space-y-1.5">
                <div className="flex justify-between text-xs text-stone-600">
                  <span>Accommodation Total:</span>
                  <span>
                    {formatMoneyFromNGN(
                      selectedBooking.quote.totalAmountNGN,
                      currency
                    )}
                  </span>
                </div>
                <div className="flex justify-between text-xs text-stone-600">
                  <span>
                    Department Service Orders (
                    {billServiceToStay ? 'Billed' : 'Complimentary'}):
                  </span>
                  <span>
                    {billServiceToStay
                      ? formatMoneyFromNGN(folioServiceTotalNGN, currency)
                      : formatMoneyFromNGN(0, currency)}
                  </span>
                </div>
                <div className="flex justify-between text-xs text-emerald-700">
                  <span>Paid Upfront Menu Orders (Not Re-Billed):</span>
                  <span>
                    {formatMoneyFromNGN(folioPaidUpfrontTotalNGN, currency)}
                  </span>
                </div>
                <div className="flex justify-between items-baseline pt-1">
                  <span className="font-bold text-stone-900">
                    Stay Paid ({selectedBooking.gateway}):
                  </span>
                  <span className="text-xl font-bold text-[#dfa974]">
                    {formatMoneyFromNGN(
                      selectedBooking.quote.totalAmountNGN,
                      currency
                    )}
                  </span>
                </div>
              </div>

              {folioCopiedMsg && (
                <p className="text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded p-2">
                  {folioCopiedMsg}
                </p>
              )}

              <div className="pt-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  {(selectedBooking.status as ReservationLifecycleStatus) !==
                    'COMPLETED' &&
                    (selectedBooking.status as ReservationLifecycleStatus) !==
                      'CANCELLED' && (
                      <button
                        type="button"
                        onClick={() =>
                          handleReservationLifecycleAction(
                            selectedBooking.bookingReference,
                            'COMPLETED'
                          )
                        }
                        className="bg-[#19191a] hover:bg-stone-800 text-white text-xs font-semibold uppercase tracking-wider px-4 py-2.5 rounded transition cursor-pointer"
                      >
                        Complete Check-Out
                      </button>
                    )}
                  <button
                    type="button"
                    onClick={handleCopyFolioSummary}
                    className="border border-stone-300 bg-white hover:border-[#dfa974] text-stone-800 text-xs font-semibold uppercase tracking-wider px-3.5 py-2.5 rounded transition cursor-pointer"
                  >
                    Copy Summary
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="border border-stone-300 bg-white hover:border-[#dfa974] text-stone-800 text-xs font-semibold uppercase tracking-wider px-3.5 py-2.5 rounded transition cursor-pointer"
                  >
                    Print Folio
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedBooking(null)}
                  className="bg-[#dfa974] text-white text-xs font-semibold uppercase tracking-widest px-5 py-2.5 rounded cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}