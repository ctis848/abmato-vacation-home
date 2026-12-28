'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import Navbar from '@/components/Navbar';
import DuplicateAccountDialog, {
  type DuplicateAccountInfo,
} from '@/components/admin/DuplicateAccountDialog';
import {
  STAFF_SESSION_EVENT,
  STAFF_SESSION_STORAGE_KEY,
  useGlobalStaffMessenger,
} from '@/components/GlobalStaffMessengerProvider';
import { FloatingInternalMessage } from '@/components/InternalMessengerToast';
import { ABMATO_PROPERTIES } from '@/data/properties';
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
  | 'restrictions'
  | 'channels'
  | 'housekeeping'
  | 'fx'
  | 'finance'
  | 'outbox'
  | 'audit'
  | 'inventory'
  | 'bookings'
  | 'payment-log'
  | 'service'
  | 'menu-chart'
  | 'purchase'
  | 'staff'
  | 'messages'
  | 'permissions'
  | 'tenants';

type PurchaseSubTabId =
  | 'supplier'
  | 'suppliers'
  | 'purchase-orders'
  | 'invoices'
  | 'payments'
  | 'returns'
  | 'credit-notes';

type ReservationLifecycleStatus = BookingStatus;
type PaymentLogSource = 'INITIAL_BOOKING' | 'WALK_IN' | 'VERIFY_CALLBACK' | 'WEBHOOK';
type PaymentLogStatus = 'SUCCESS' | 'FAILED' | 'PENDING';
type HousekeepingStatus = 'CLEAN' | 'DIRTY' | 'INSPECTING' | 'OUT_OF_SERVICE';

export type SubscriptionPlan = 'STARTER' | 'GROWTH' | 'ENTERPRISE';
export type SubscriptionStatus = 'TRIAL' | 'ACTIVE' | 'SUSPENDED';

export interface SubscriptionFeatureFlags {
  otaSync: boolean;
  menuChart: boolean;
  purchaseLedger: boolean;
  auditExport: boolean;
}

export interface TenantSubscriptionRecord {
  tenantId: string;
  propertyName: string;
  slug: string;
  customDomain?: string;
  contactEmail: string;
  plan: SubscriptionPlan;
  status: SubscriptionStatus;
  primaryCurrency: CurrencyCode;
  branches: string[];
  maxRooms: number;
  maxStaff: number;
  maxBranches: number;
  features: SubscriptionFeatureFlags;
  billingCycleEnd: string;
  createdAt: string;
}

interface TenantBranchOption {
  id: string;
  code: string;
  name: string;
  cityLabel: string;
  isActive: boolean;
}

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

type InventoryRowWithPrice = InventoryItem & { salesPriceNGN?: number };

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

interface LedgerSummaryPayload {
  generatedAt: string;
  totals: {
    bookingCount: number;
    driftedCount: number;
    snapshotTotalMinor: number;
    chargesMinor: number;
    paymentsMinor: number;
    refundsMinor: number;
    netFolioMinor: number;
    gatewayPaidNGN: number;
  };
  outbox: { pending: number; processing: number; failed: number; sent: number };
  inventory: { activeHolds: number; expiredHolds: number; bookedNights: number };
}

interface PopupDragOffset {
  x: number;
  y: number;
}

interface PopupSize {
  width: number;
  height: number;
}

const DEFAULT_TENANT_ID = 'ten_abmato';
const PLAN_LIMITS: Record<
  SubscriptionPlan,
  { maxRooms: number; maxStaff: number; maxBranches: number; monthlyPriceNGN: number }
> = {
  STARTER: { maxRooms: 15, maxStaff: 10, maxBranches: 1, monthlyPriceNGN: 45000 },
  GROWTH: { maxRooms: 60, maxStaff: 35, maxBranches: 3, monthlyPriceNGN: 120000 },
  ENTERPRISE: { maxRooms: 500, maxStaff: 250, maxBranches: 25, monthlyPriceNGN: 320000 },
};

const GATEWAY_FILTERS: Array<'All' | PaymentGateway> = ['All', 'Flutterwave'];
const DEFAULT_BRANCH_LOCATIONS: LocationName[] = ['Abuja', 'Lagos', 'Ogbomoso'];

const ADMIN_PAGE_DEFINITIONS: Array<{
  id: AdminPageId;
  title: string;
  subtitle: string;
  permission?: RbacPermission | string;
  superAdminOnly?: boolean;
}> = [
  {
    id: 'rooms',
    title: 'Location Rooms & Nightly Rates',
    subtitle: 'Create, edit, delete, and schedule nightly pricing across branches.',
    permission: 'TAB_ROOMS',
  },
  {
    id: 'restrictions',
    title: 'Rate Plans & Stay Restrictions',
    subtitle: 'Evaluate minimum nights, closed-to-arrival (CTA), and closed-to-departure (CTD) rules.',
    permission: 'TAB_ROOMS',
  },
  {
    id: 'channels',
    title: 'Channel Manager & OTA Sync',
    subtitle: 'Coordinate Airbnb, Booking.com, and iCal inventory availability pushes.',
    permission: 'TAB_ROOMS',
  },
  {
    id: 'housekeeping',
    title: 'Housekeeping & Turnovers',
    subtitle: 'Track room cleanliness, turnover readiness, inspections, and maintenance holds.',
    permission: 'TAB_SERVICE',
  },
  {
    id: 'fx',
    title: 'Multi-Currency FX Benchmarks',
    subtitle: 'Configure NGN exchange rates for USD, EUR, and GBP.',
    permission: 'TAB_FX',
  },
  {
    id: 'finance',
    title: 'Finance & Reconciliation',
    subtitle: 'Monitor snapshot totals, folio balances, drift rows, and refunds.',
    permission: 'TAB_BOOKINGS',
  },
  {
    id: 'outbox',
    title: 'Outbox & Background Workers',
    subtitle: 'Trigger hold-expiry reconciliation and async outbox event dispatch.',
    permission: 'TAB_AUDIT',
  },
  {
    id: 'audit',
    title: 'Audit Log',
    subtitle: 'Track staff account updates, dispatches, and system actions.',
    permission: 'TAB_AUDIT',
  },
  {
    id: 'inventory',
    title: 'Inventory System',
    subtitle: 'Maintain item catalog, department stock levels, sales prices, and reorder alerts.',
    permission: 'TAB_INVENTORY',
  },
  {
    id: 'bookings',
    title: 'Reservations & Payment Ledger',
    subtitle: 'Click any room reservation row to auto-load confirmation details, check in/out, and open folios.',
    permission: 'TAB_BOOKINGS',
  },
  {
    id: 'payment-log',
    title: 'Payment Log',
    subtitle: 'Verify initial advance bookings, walk-in guest payments, callback checks, and webhooks across devices.',
    permission: 'TAB_BOOKINGS',
  },
  {
    id: 'service',
    title: 'Room Service, Bar & Kitchen Queue',
    subtitle: 'Dispatch live guest orders and sync stock consumption on delivery.',
    permission: 'TAB_SERVICE',
  },
  {
    id: 'menu-chart',
    title: 'Menu Chart',
    subtitle: 'Create, edit, delete menu items and prices, toggle availability, and save to database.',
    permission: 'TAB_MENU_CHART',
  },
  {
    id: 'purchase',
    title: 'Purchase Management',
    subtitle: 'Handle suppliers, purchase orders, supplier invoices, payments, returns, and credit notes.',
    permission: 'TAB_PURCHASE',
  },
  {
    id: 'staff',
    title: 'Create Staff Account',
    subtitle: 'Provision and manage staff users, roles, passwords, and branch assignments.',
    permission: 'TAB_STAFF',
  },
  {
    id: 'messages',
    title: 'Internal Messages',
    subtitle: 'Send direct or branch-wide operational messages to staff.',
    permission: 'SEND_INTERNAL_MESSAGES',
  },
  {
    id: 'permissions',
    title: 'User Permission Levels',
    subtitle: 'Super Admin role matrix for page visibility and action permissions.',
    permission: 'TAB_PERMISSIONS',
    superAdminOnly: true,
  },
  {
    id: 'tenants',
    title: 'Property Subscriptions & SaaS',
    subtitle: 'Register new hotels/vacation homes, manage plan limits, toggle status, and scope tenant logins.',
    permission: 'TAB_TENANTS',
    superAdminOnly: true,
  },
];

const UNIQUE_SIDEBAR_PERMISSION_PAGES = Array.from(
  ADMIN_PAGE_DEFINITIONS.reduce((map, pageItem) => {
    if (pageItem.permission) {
      const key = pageItem.permission as RbacPermission;
      if (!map.has(key)) map.set(key, pageItem);
    }
    return map;
  }, new Map<RbacPermission, (typeof ADMIN_PAGE_DEFINITIONS)[number]>()).values()
);

const UNIQUE_ACTION_PERMISSIONS = Array.from(new Set<RbacPermission>(ALL_RBAC_PERMISSIONS));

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
  'CEO',
  'MANAGER',
  'ACCOUNTANT',
  'AUDIT',
  'KITCHEN_BAR_STAFF',
  'HOUSEKEEPING',
  'SUPER_ADMIN',
];

const PERMISSION_MATRIX_STORAGE_KEY = 'abmato_role_permissions_matrix';
const SCHEDULED_RATES_STORAGE_KEY = 'abmato_scheduled_room_rates_v1';
const TENANT_CONTEXT_OVERRIDE_KEY = 'abmato_active_tenant_override';
const FETCH_TIMEOUT_MS = 12000;

function normalizeToken(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = FETCH_TIMEOUT_MS
) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      credentials: 'include',
      ...init,
      signal: controller.signal,
    });
  } finally {
    window.clearTimeout(timer);
  }
}

function readStoredRoleMatrix(): Record<StaffRole, RbacPermission[]> {
  const base = getRolePermissionsMatrix();
  if (typeof window === 'undefined') return base;
  try {
    const raw = window.localStorage.getItem(PERMISSION_MATRIX_STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<Record<StaffRole, RbacPermission[]>>;
    return { ...base, ...parsed };
  } catch {
    return base;
  }
}

function writeStoredRoleMatrix(matrix: Record<StaffRole, RbacPermission[]>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PERMISSION_MATRIX_STORAGE_KEY, JSON.stringify(matrix));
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
    window.localStorage.setItem(SCHEDULED_RATES_STORAGE_KEY, JSON.stringify(rules));
  } catch {
    // Ignore storage errors
  }
}

function formatMinorNGN(minor: number): string {
  return formatMoneyFromNGN(Math.round(minor / 100), 'NGN');
}

function formatDateShort(isoOrSql: string): string {
  if (!isoOrSql) return '—';
  const d = new Date(isoOrSql);
  if (Number.isNaN(d.getTime())) return isoOrSql.slice(0, 10);
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

export default function AdminBookingsPage() {
  const sequenceRef = useRef<number>(1);
  const nextSeq = () => {
    sequenceRef.current += 1;
    return sequenceRef.current;
  };

  const { setActiveStaffSession, clearStaffSession, refreshMessengerData, sendInternalMessage } =
    useGlobalStaffMessenger();

  const [currency, setCurrency] = useState<CurrencyCode>('NGN');
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(true);
  const [tenantBranches, setTenantBranches] = useState<TenantBranchOption[]>([]);
  const [activeTenantOverride, setActiveTenantOverride] = useState<string>(() => {
    if (typeof window === 'undefined') return DEFAULT_TENANT_ID;
    return window.sessionStorage.getItem(TENANT_CONTEXT_OVERRIDE_KEY) || DEFAULT_TENANT_ID;
  });

  const [bookings, setBookings] = useState<BookingRecord[]>([]);
  const [paymentLogs, setPaymentLogs] = useState<PaymentLogEntry[]>([]);
  const [paymentSourceFilter, setPaymentSourceFilter] = useState<'All' | PaymentLogSource>('All');
  const [paymentStatusFilter, setPaymentStatusFilter] = useState<'All' | PaymentLogStatus>('All');
  const [bookingStatusFilter, setBookingStatusFilter] = useState<'All' | ReservationLifecycleStatus>('All');
  const [bookingActionMsg, setBookingActionMsg] = useState<string | null>(null);
  const [bookingActionError, setBookingActionError] = useState<string | null>(null);
  const [bookingBusyRef, setBookingBusyRef] = useState<string | null>(null);
  const [billServiceToStay, setBillServiceToStay] = useState<boolean>(true);
  const [folioCopiedMsg, setFolioCopiedMsg] = useState<string | null>(null);

  const folioDialogRef = useRef<HTMLDivElement | null>(null);
  const roomFormRef = useRef<HTMLFormElement | null>(null);
  const newStaffEmailInputRef = useRef<HTMLInputElement | null>(null);
  const [folioOffset, setFolioOffset] = useState<PopupDragOffset>({ x: 0, y: 0 });
  const [folioSize, setFolioSize] = useState<PopupSize | null>(null);
  const [isFolioDragging, setIsFolioDragging] = useState<boolean>(false);
  const [isFolioResizing, setIsFolioResizing] = useState<boolean>(false);
  const folioDragStartRef = useRef<{
    pointerX: number;
    pointerY: number;
    originX: number;
    originY: number;
  } | null>(null);
  const folioResizeStartRef = useRef<{
    pointerX: number;
    pointerY: number;
    startWidth: number;
    startHeight: number;
  } | null>(null);

  const [serviceRequests, setServiceRequests] = useState<HospitalityServiceRequest[]>([]);
  const [serviceStatusMsg, setServiceStatusMsg] = useState<string | null>(null);
  const [departmentFilter, setDepartmentFilter] = useState<'All' | ServiceDepartment>('All');
  const [trafficMode, setTrafficMode] = useState<'NORMAL' | 'HIGH_VOLUME' | 'HOLD'>('NORMAL');

  const [housekeepingMap, setHousekeepingMap] = useState<Record<string, HousekeepingStatus>>({});
  const [housekeepingNotice, setHousekeepingNotice] = useState<string | null>(null);

  const [restrictionCheckIn, setRestrictionCheckIn] = useState<string>('2027-02-10');
  const [restrictionCheckOut, setRestrictionCheckOut] = useState<string>('2027-02-13');
  const [restrictionMinNights, setRestrictionMinNights] = useState<string>('2');
  const [restrictionCta, setRestrictionCta] = useState<boolean>(false);
  const [restrictionCtd, setRestrictionCtd] = useState<boolean>(false);
  const [restrictionResult, setRestrictionResult] = useState<string | null>(null);
  const [channelProvider, setChannelProvider] = useState<'Airbnb' | 'Booking.com' | 'iCal'>('Airbnb');
  const [channelSyncNotice, setChannelSyncNotice] = useState<string | null>(null);

  const [workerSecretInput, setWorkerSecretInput] = useState<string>('');
  const workerSecretRef = useRef<string>('');
  const [ledgerSummary, setLedgerSummary] = useState<LedgerSummaryPayload | null>(null);
  const [workerNotice, setWorkerNotice] = useState<string | null>(null);
  const [refundBookingRef, setRefundBookingRef] = useState<string>('');
  const [refundAmountNGN, setRefundAmountNGN] = useState<string>('0');
  const [refundReason, setRefundReason] = useState<string>('Guest adjustment');

  const [menuChartItems, setMenuChartItems] = useState<MenuChartItem[]>([]);
  const [menuName, setMenuName] = useState<string>('');
  const [menuDepartment, setMenuDepartment] = useState<ServiceDepartment>('Kitchen');
  const [menuPriceNGN, setMenuPriceNGN] = useState<string>('10000');
  const [menuDescription, setMenuDescription] = useState<string>('');
  const [menuAvailable, setMenuAvailable] = useState<boolean>(true);
  const [editingMenuId, setEditingMenuId] = useState<string | null>(null);
  const [menuNotice, setMenuNotice] = useState<string | null>(null);
  const [menuBusyId, setMenuBusyId] = useState<string | null>(null);

  const [, setIsLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [searchTerm, setSearchTerm] = useState<string>('');
  const [gatewayFilter, setGatewayFilter] = useState<'All' | PaymentGateway>('All');
  const [locationFilter, setLocationFilter] = useState<'All' | LocationName>('All');
  const [selectedBooking, setSelectedBooking] = useState<BookingRecord | null>(null);
  const [ledgerConfirmationBooking, setLedgerConfirmationBooking] = useState<BookingRecord | null>(null);

  const [sessionChecked, setSessionChecked] = useState<boolean>(false);
  const [activeStaff, setActiveStaff] = useState<StaffUser | null>(null);
  const [loginTenantId, setLoginTenantId] = useState<string>(DEFAULT_TENANT_ID);
  const [loginEmail, setLoginEmail] = useState<string>('');
  const [loginPassword, setLoginPassword] = useState<string>('');
  const [loginSubmitting, setLoginSubmitting] = useState<boolean>(false);
  const [loginMessage, setLoginMessage] = useState<string | null>(null);

  const [authMode, setAuthMode] = useState<'LOGIN' | 'FORGOT'>('LOGIN');
  const [resetEmail, setResetEmail] = useState<string>('');
  const [resetToken, setResetToken] = useState<string>('');
  const [resetNewPassword, setResetNewPassword] = useState<string>('');
  const [resetStep, setResetStep] = useState<'REQUEST' | 'VERIFY'>('REQUEST');
  const [resetNotice, setResetNotice] = useState<string | null>(null);
  const [resetBusy, setResetBusy] = useState<boolean>(false);

  const [staffUsers, setStaffUsers] = useState<StaffUser[]>([]);
  const [newStaffName, setNewStaffName] = useState<string>('');
  const [newStaffEmail, setNewStaffEmail] = useState<string>('');
  const [newStaffPassword, setNewStaffPassword] = useState<string>('');
  const [newStaffRole, setNewStaffRole] = useState<StaffRole>('RECEPTIONIST');
  const [newStaffLocation, setNewStaffLocation] = useState<LocationName | 'ALL'>('Abuja');
  const [duplicateAccountDialog, setDuplicateAccountDialog] =
    useState<DuplicateAccountInfo | null>(null);

  const [editingStaff, setEditingStaff] = useState<StaffUser | null>(null);
  const [editStaffName, setEditStaffName] = useState<string>('');
  const [editStaffEmail, setEditStaffEmail] = useState<string>('');
  const [editStaffRole, setEditStaffRole] = useState<StaffRole>('RECEPTIONIST');
  const [editStaffLocation, setEditStaffLocation] = useState<LocationName | 'ALL'>('Abuja');
  const [editStaffActive, setEditStaffActive] = useState<boolean>(true);

  const [passwordTargetUser, setPasswordTargetUser] = useState<StaffUser | null>(null);
  const [nextStaffPassword, setNextStaffPassword] = useState<string>('');
  const [staffNotice, setStaffNotice] = useState<string | null>(null);
  const [staffError, setStaffError] = useState<string | null>(null);
  const [creatingStaff, setCreatingStaff] = useState<boolean>(false);
  const [updatingStaff, setUpdatingStaff] = useState<boolean>(false);
  const [passwordBusy, setPasswordBusy] = useState<boolean>(false);
  const [deletingStaffId, setDeletingStaffId] = useState<string | null>(null);

  // SaaS Property Subscriptions State
  const [subscriptions, setSubscriptions] = useState<TenantSubscriptionRecord[]>([]);
  const [subLoading, setSubLoading] = useState<boolean>(false);
  const [subSubmitting, setSubSubmitting] = useState<boolean>(false);
  const [subBusyId, setSubBusyId] = useState<string | null>(null);
  const [subNotice, setSubNotice] = useState<string | null>(null);
  const [subError, setSubError] = useState<string | null>(null);
  const [subSearch, setSubSearch] = useState<string>('');
  const [subPlanFilter, setSubPlanFilter] = useState<'ALL' | SubscriptionPlan>('ALL');
  const [subStatusFilter, setSubStatusFilter] = useState<'ALL' | SubscriptionStatus>('ALL');
  const [subPropertyName, setSubPropertyName] = useState<string>('');
  const [subTenantId, setSubTenantId] = useState<string>('');
  const [subCustomDomain, setSubCustomDomain] = useState<string>('');
  const [subContactEmail, setSubContactEmail] = useState<string>('');
  const [subPlan, setSubPlan] = useState<SubscriptionPlan>('GROWTH');
  const [subStatus, setSubStatus] = useState<SubscriptionStatus>('ACTIVE');
  const [subCurrency, setSubCurrency] = useState<CurrencyCode>('NGN');
  const [subBranchesText, setSubBranchesText] = useState<string>('Main Wing, Annex');
  const [subBillingDays, setSubBillingDays] = useState<string>('30');
  const [subMaxRooms, setSubMaxRooms] = useState<string>(String(PLAN_LIMITS.GROWTH.maxRooms));
  const [subMaxStaff, setSubMaxStaff] = useState<string>(String(PLAN_LIMITS.GROWTH.maxStaff));
  const [subMaxBranches, setSubMaxBranches] = useState<string>(String(PLAN_LIMITS.GROWTH.maxBranches));
  const [subFeatures, setSubFeatures] = useState<SubscriptionFeatureFlags>({
    otaSync: true,
    menuChart: true,
    purchaseLedger: true,
    auditExport: true,
  });
  const [subOwnerName, setSubOwnerName] = useState<string>('');
  const [subOwnerEmail, setSubOwnerEmail] = useState<string>('');
  const [subOwnerPassword, setSubOwnerPassword] = useState<string>('');
  const [selectedSubInvite, setSelectedSubInvite] = useState<TenantSubscriptionRecord | null>(null);

  const [myProfileOpen, setMyProfileOpen] = useState<boolean>(false);
  const [myProfileTab, setMyProfileTab] = useState<'PROFILE' | 'PASSWORD'>('PROFILE');
  const [myProfileName, setMyProfileName] = useState<string>('');
  const [myProfileEmail, setMyProfileEmail] = useState<string>('');
  const [myNewPassword, setMyNewPassword] = useState<string>('');
  const [myConfirmPassword, setMyConfirmPassword] = useState<string>('');
  const [myProfileBusy, setMyProfileBusy] = useState<boolean>(false);
  const [myProfileNotice, setMyProfileNotice] = useState<string | null>(null);
  const [myProfileError, setMyProfileError] = useState<string | null>(null);

  const [internalMessages, setInternalMessages] = useState<FloatingInternalMessage[]>([]);
  const [chatUserFilter] = useState<string>('all');
  const [msgRecipient, setMsgRecipient] = useState<string>('ALL_STAFF');
  const [msgLocation] = useState<LocationName | 'ALL'>('ALL');
  const [msgSubject, setMsgSubject] = useState<string>('Operations Update');
  const [msgBody, setMsgBody] = useState<string>('');
  const [msgStatus, setMsgStatus] = useState<string | null>(null);

  const [roleMatrix, setRoleMatrix] = useState<Record<StaffRole, RbacPermission[]>>(() =>
    readStoredRoleMatrix()
  );
  const [selectedConfigRole, setSelectedConfigRole] =
    useState<Exclude<StaffRole, 'SUPER_ADMIN'>>('RECEPTIONIST');
  const [draftPermissions, setDraftPermissions] = useState<RbacPermission[]>(
    () => readStoredRoleMatrix().RECEPTIONIST ?? []
  );
  const [permissionMessage, setPermissionMessage] = useState<string | null>(null);

  const [stockItemList, setStockItemList] = useState<StockItemCatalogEntry[]>([]);
  const [inventoryItems, setInventoryItems] = useState<InventoryRowWithPrice[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [auditActionFilter, setAuditActionFilter] = useState<string>('ALL');

  const [units, setUnits] = useState<PropertyUnit[]>(ABMATO_PROPERTIES);
  const [editingUnitId, setEditingUnitId] = useState<string | null>(null);
  const [newLocation, setNewLocation] = useState<LocationName>('Abuja');
  const [newApartmentName, setNewApartmentName] = useState<string>('Abmato Abuja');
  const [newRoomName, setNewRoomName] = useState<string>('');
  const [newUnitCode, setNewUnitCode] = useState<string>('');
  const [newCategory, setNewCategory] = useState<PropertyCategory>('Hotel Suite');
  const [newNightlyRateNGN, setNewNightlyRateNGN] = useState<string>('50000');
  const [discountPercent] = useState<string>('0');
  const [unitStatusMsg, setUnitStatusMsg] = useState<string | null>(null);
  const [unitBusyId, setUnitBusyId] = useState<string | null>(null);

  const [rateSchedules, setRateSchedules] = useState<ScheduledRoomRateRule[]>(() =>
    readStoredRateSchedules()
  );
  const [calendarPreviewDate] = useState<string>('2026-12-20');
  const [scheduleUnitId, setScheduleUnitId] = useState<string>('');
  const [scheduleStartDate, setScheduleStartDate] = useState<string>('2026-12-20');
  const [scheduleEndDate, setScheduleEndDate] = useState<string>('2026-12-20');
  const [scheduleRateNGN, setScheduleRateNGN] = useState<string>('65000');
  const [scheduleLabel, setScheduleLabel] = useState<string>('Scheduled Rate');
  const [scheduleNotice, setScheduleNotice] = useState<string | null>(null);

  const [ngnPerUsd, setNgnPerUsd] = useState<string>('1600');
  const [ngnPerEur, setNgnPerEur] = useState<string>('1730');
  const [ngnPerGbp, setNgnPerGbp] = useState<string>('2020');
  const [fxMessage, setFxMessage] = useState<string | null>(null);

  const [purchaseSubTab, setPurchaseSubTab] = useState<PurchaseSubTabId>('supplier');
  const [suppliers, setSuppliers] = useState<SupplierRecord[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrderRecord[]>([]);
  const [purchaseInvoices, setPurchaseInvoices] = useState<PurchaseInvoiceRecord[]>([]);
  const [supplierPayments, setSupplierPayments] = useState<SupplierPaymentRecord[]>([]);
  const [purchaseReturns, setPurchaseReturns] = useState<PurchaseReturnRecord[]>([]);
  const [creditNotes, setCreditNotes] = useState<SupplierCreditNoteRecord[]>([]);
  const [purchaseNotice, setPurchaseNotice] = useState<string | null>(null);
  const [poLocation, setPoLocation] = useState<LocationName>('Abuja');
  const [poItemsSummary, setPoItemsSummary] = useState<string>('');
  const [poAmountNGN, setPoAmountNGN] = useState<string>('0');

  const [activePage, setActivePage] = useState<AdminPageId>('rooms');
  const loadedTabsRef = useRef<Set<AdminPageId>>(new Set());
  const sessionExpiredHandledRef = useRef<boolean>(false);

  const isSuperAdmin = activeStaff?.role === 'SUPER_ADMIN';

  const tenantHeaders = useCallback(
    (extra: Record<string, string> = {}): Record<string, string> => {
      const headers: Record<string, string> = { ...extra };
      if (activeTenantOverride && activeTenantOverride !== DEFAULT_TENANT_ID) {
        headers['x-tenant-id'] = activeTenantOverride;
      }
      return headers;
    },
    [activeTenantOverride]
  );

  const handleUnauthorized = useCallback(
    (message = 'Your staff session expired. Please sign in again.') => {
      if (sessionExpiredHandledRef.current) return;
      sessionExpiredHandledRef.current = true;
      loadedTabsRef.current.clear();
      setActiveStaff(null);
      setSelectedBooking(null);
      setLedgerConfirmationBooking(null);
      setMyProfileOpen(false);
      setDuplicateAccountDialog(null);
      setStaffError(null);
      setLoginMessage(message);
      clearStaffSession();
    },
    [clearStaffSession]
  );

  const branchLocations = useMemo<LocationName[]>(() => {
    if (tenantBranches.length > 0) {
      return tenantBranches.map((b) => b.name as LocationName);
    }
    return DEFAULT_BRANCH_LOCATIONS;
  }, [tenantBranches]);

  const locationFilters = useMemo<Array<'All' | LocationName>>(
    () => ['All', ...branchLocations],
    [branchLocations]
  );

  useEffect(() => {
    workerSecretRef.current = workerSecretInput;
  }, [workerSecretInput]);

  const hasNamedPermission = useCallback(
    (permissionName: string): boolean => {
      if (!activeStaff) return false;
      if (activeStaff.role === 'SUPER_ADMIN') return true;
      const grantedForRole = (roleMatrix[activeStaff.role] ?? []) as string[];
      if (grantedForRole.length > 0) return grantedForRole.includes(permissionName);
      return (ALL_RBAC_PERMISSIONS as readonly string[]).includes(permissionName)
        ? hasPermission(activeStaff.role, permissionName as RbacPermission)
        : false;
    },
    [activeStaff, roleMatrix]
  );

  const canEditRoomOrUnitPrice =
    hasNamedPermission('EDIT_ROOM_PRICE') || hasNamedPermission('EDIT_UNIT_PRICE');
  const canEditDiscount = hasNamedPermission('EDIT_DISCOUNT');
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
      if (pageMeta.permission && grantedForRole.includes(pageMeta.permission)) return true;
      switch (pageId) {
        case 'rooms':
        case 'restrictions':
        case 'channels':
          return grantedForRole.includes('MANAGE_PROPERTIES');
        case 'fx':
          return grantedForRole.includes('MANAGE_FX_RATES');
        case 'audit':
        case 'outbox':
          return grantedForRole.includes('VIEW_AUDIT_LOGS');
        case 'inventory':
          return grantedForRole.includes('MANAGE_INVENTORY');
        case 'bookings':
        case 'payment-log':
        case 'finance':
          return grantedForRole.includes('VIEW_BOOKINGS');
        case 'service':
        case 'housekeeping':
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

  const hasAllLocationAccess = useMemo(
    () => Boolean(activeStaff && (activeStaff.role === 'SUPER_ADMIN' || activeStaff.location === 'ALL')),
    [activeStaff]
  );

  const assignedBranch: LocationName | null = useMemo(() => {
    if (!activeStaff || hasAllLocationAccess) return null;
    if (branchLocations.includes(activeStaff.location as LocationName)) {
      return activeStaff.location as LocationName;
    }
    return branchLocations[0] ?? 'Abuja';
  }, [activeStaff, hasAllLocationAccess, branchLocations]);

  const effectiveLocationFilter: 'All' | LocationName = useMemo(
    () => (!hasAllLocationAccess && assignedBranch ? assignedBranch : locationFilter),
    [hasAllLocationAccess, assignedBranch, locationFilter]
  );

  const allowedBranchLocations: LocationName[] = useMemo(
    () => (!hasAllLocationAccess && assignedBranch ? [assignedBranch] : branchLocations),
    [hasAllLocationAccess, assignedBranch, branchLocations]
  );

  const activeSubscriptionPlan = useMemo(() => {
    return (
      subscriptions.find((s) => s.tenantId === activeTenantOverride) ??
      subscriptions.find((s) => s.tenantId === DEFAULT_TENANT_ID) ??
      null
    );
  }, [subscriptions, activeTenantOverride]);

  const roomQuotaReached = useMemo(() => {
    if (!activeSubscriptionPlan) return false;
    return units.length >= activeSubscriptionPlan.maxRooms;
  }, [activeSubscriptionPlan, units.length]);

  const staffQuotaReached = useMemo(() => {
    if (!activeSubscriptionPlan) return false;
    return staffUsers.length >= activeSubscriptionPlan.maxStaff;
  }, [activeSubscriptionPlan, staffUsers.length]);

  useEffect(() => {
    let active = true;
    const loadBranches = async () => {
      try {
        const res = await fetchWithTimeout('/api/branches', {
          cache: 'no-store',
          headers: tenantHeaders(),
        });
        if (!res.ok || !active) return;
        const data = await res.json();
        if (Array.isArray(data.branches) && data.branches.length > 0) {
          setTenantBranches(data.branches as TenantBranchOption[]);
        }
      } catch {
        // Fallback to default branches
      }
    };
    void loadBranches();
    return () => {
      active = false;
    };
  }, [tenantHeaders]);

  useEffect(() => {
    let cancelled = false;

    const hydrateSession = async () => {
      try {
        const res = await fetchWithTimeout('/api/auth/session', { cache: 'no-store' });
        if (cancelled) return;
        if (res.ok) {
          const data = await res.json().catch(() => ({}));
          if (data?.authenticated && data?.user) {
            sessionExpiredHandledRef.current = false;
            const user = data.user as StaffUser;
            setActiveStaff(user);
            setActiveStaffSession(user);
            setSessionChecked(true);
            return;
          }
        }
      } catch {
        // Fall through to cleared state on session check failure
      }
      if (!cancelled) {
        setActiveStaff(null);
        setSelectedBooking(null);
        setLedgerConfirmationBooking(null);
        clearStaffSession();
        setSessionChecked(true);
      }
    };

    void hydrateSession();

    const onEvent = () => {
      try {
        const saved = window.sessionStorage.getItem(STAFF_SESSION_STORAGE_KEY);
        if (!saved) {
          setActiveStaff(null);
          setSelectedBooking(null);
          setLedgerConfirmationBooking(null);
        }
      } catch {
        setActiveStaff(null);
      }
    };
    window.addEventListener(STAFF_SESSION_EVENT, onEvent);
    window.addEventListener('storage', onEvent);
    return () => {
      cancelled = true;
      window.removeEventListener(STAFF_SESSION_EVENT, onEvent);
      window.removeEventListener('storage', onEvent);
    };
  }, [setActiveStaffSession, clearStaffSession]);

  const loadSubscriptions = useCallback(async () => {
    if (!isSuperAdmin) return;
    setSubLoading(true);
    setSubError(null);
    try {
      const res = await fetchWithTimeout('/api/tenants/subscriptions', { cache: 'no-store' });
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSubError(data.error || `Could not load subscriptions (${res.status}).`);
        return;
      }
      if (Array.isArray(data.subscriptions)) {
        setSubscriptions(data.subscriptions as TenantSubscriptionRecord[]);
      }
    } catch {
      setSubError('Network error while loading property subscriptions.');
    } finally {
      setSubLoading(false);
    }
  }, [isSuperAdmin, handleUnauthorized]);

  const loadUnits = useCallback(async () => {
    try {
      const res = await fetchWithTimeout('/api/properties', {
        cache: 'no-store',
        headers: tenantHeaders(),
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.units) && data.units.length > 0) {
          setUnits(data.units as PropertyUnit[]);
        }
      }
    } catch {
      // Ignore
    }
  }, [tenantHeaders]);

  const loadMenuChart = useCallback(async () => {
    try {
      const res = await fetchWithTimeout('/api/menu-chart?includeUnavailable=true', {
        cache: 'no-store',
        headers: tenantHeaders(),
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.items)) setMenuChartItems(data.items as MenuChartItem[]);
      }
    } catch {
      // Ignore
    }
  }, [tenantHeaders]);

  const loadInternalMessages = useCallback(async () => {
    try {
      const res = await fetchWithTimeout('/api/messages', {
        cache: 'no-store',
        headers: tenantHeaders(),
      });
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.messages)) {
          setInternalMessages(data.messages as FloatingInternalMessage[]);
        }
      }
    } catch {
      // Ignore
    }
  }, [handleUnauthorized, tenantHeaders]);

  const loadStaffUsers = useCallback(async () => {
    try {
      const res = await fetchWithTimeout('/api/staff', {
        cache: 'no-store',
        headers: tenantHeaders(),
      });
      if (res.status === 401) {
        handleUnauthorized();
        return false;
      }
      const data = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(data.users)) {
        setStaffError(null);
        setStaffUsers(data.users as StaffUser[]);
        return true;
      }
      if (!res.ok) {
        setStaffError(data.error || `Could not reload staff list (${res.status}).`);
      }
      return false;
    } catch {
      setStaffError('Timed out reloading staff list.');
      return false;
    }
  }, [handleUnauthorized, tenantHeaders]);

  const loadLedgerSummary = useCallback(async () => {
    try {
      const headers = tenantHeaders();
      const secret = workerSecretRef.current.trim();
      if (secret) headers['x-worker-secret'] = secret;
      const res = await fetchWithTimeout('/api/pms/ledger-summary?limit=25', { cache: 'no-store', headers });
      if (res.ok) setLedgerSummary((await res.json()) as LedgerSummaryPayload);
    } catch {
      // Ignore
    }
  }, [tenantHeaders]);

  const sidebarPages = useMemo(() => {
    const badgeMap: Partial<Record<AdminPageId, string>> = {
      rooms: `${units.length}`,
      restrictions: 'Rules',
      channels: 'OTA',
      housekeeping: `${units.length}`,
      fx: currency,
      finance: ledgerSummary ? `${ledgerSummary.totals.driftedCount} Drift` : 'Ledger',
      outbox: ledgerSummary ? `${ledgerSummary.outbox.pending} Q` : 'Workers',
      audit: `${auditLogs.length}`,
      inventory: `${inventoryItems.length}`,
      bookings: `${bookings.length}`,
      'payment-log': `${paymentLogs.length}`,
      service: `${serviceRequests.length}`,
      'menu-chart': `${menuChartItems.length}`,
      purchase: `${purchaseOrders.length}`,
      staff: `${staffUsers.length}`,
      messages: `${internalMessages.length}`,
      permissions: 'RBAC',
      tenants: `${subscriptions.length || 1}`,
    };
    return ADMIN_PAGE_DEFINITIONS.filter((p) => isPagePermitted(p.id)).map((p) => ({
      ...p,
      badge: badgeMap[p.id],
    }));
  }, [
    isPagePermitted,
    units.length,
    currency,
    ledgerSummary,
    auditLogs.length,
    inventoryItems.length,
    bookings.length,
    paymentLogs.length,
    serviceRequests.length,
    menuChartItems.length,
    purchaseOrders.length,
    staffUsers.length,
    internalMessages.length,
    subscriptions.length,
  ]);

  const effectivePage: AdminPageId = useMemo(
    () => (isPagePermitted(activePage) ? activePage : sidebarPages[0]?.id ?? 'rooms'),
    [activePage, isPagePermitted, sidebarPages]
  );

  const runTabFetch = useCallback(
    async (tab: AdminPageId, isCancelled?: () => boolean) => {
      switch (tab) {
        case 'tenants': {
          await loadSubscriptions();
          break;
        }
        case 'staff': {
          const res = await fetchWithTimeout('/api/staff', {
            cache: 'no-store',
            headers: tenantHeaders(),
          });
          if (res.status === 401) {
            handleUnauthorized();
            return;
          }
          const data = await res.json().catch(() => ({}));
          if (isCancelled?.()) return;
          if (res.ok && Array.isArray(data.users)) {
            setStaffError(null);
            setStaffUsers(data.users as StaffUser[]);
          } else if (!res.ok) {
            setStaffError(data.error || `Could not reload staff list (${res.status}).`);
          }
          break;
        }
        case 'bookings': {
          const res = await fetchWithTimeout('/api/bookings', {
            cache: 'no-store',
            headers: tenantHeaders(),
          });
          if (res.status === 401) {
            handleUnauthorized();
            return;
          }
          const data = await res.json().catch(() => ({}));
          if (isCancelled?.()) return;
          if (!res.ok) {
            setErrorMsg(data.error || 'Failed to load reservations.');
            setIsLoading(false);
            return;
          }
          const list: BookingRecord[] = Array.isArray(data.bookings) ? data.bookings : [];
          setBookings(list);
          if (list.length > 0) setLedgerConfirmationBooking((prev) => prev ?? list[0]);
          setErrorMsg(null);
          setIsLoading(false);
          break;
        }
        case 'payment-log': {
          const res = await fetchWithTimeout('/api/payments/log', {
            cache: 'no-store',
            headers: tenantHeaders(),
          });
          if (res.status === 401) {
            handleUnauthorized();
            return;
          }
          const data = await res.json().catch(() => ({}));
          if (isCancelled?.()) return;
          if (res.ok && Array.isArray(data.logs)) setPaymentLogs(data.logs as PaymentLogEntry[]);
          break;
        }
        case 'rooms':
        case 'housekeeping': {
          const res = await fetchWithTimeout('/api/properties', {
            cache: 'no-store',
            headers: tenantHeaders(),
          });
          const data = await res.json().catch(() => ({}));
          if (isCancelled?.()) return;
          if (res.ok && Array.isArray(data.units) && data.units.length > 0) {
            setUnits(data.units as PropertyUnit[]);
          }
          break;
        }
        case 'service': {
          const res = await fetchWithTimeout('/api/service-requests', {
            cache: 'no-store',
            headers: tenantHeaders(),
          });
          const data = await res.json().catch(() => ({}));
          if (isCancelled?.()) return;
          if (res.ok && Array.isArray(data.requests)) {
            setServiceRequests(data.requests as HospitalityServiceRequest[]);
          }
          break;
        }
        case 'menu-chart': {
          const res = await fetchWithTimeout('/api/menu-chart?includeUnavailable=true', {
            cache: 'no-store',
            headers: tenantHeaders(),
          });
          const data = await res.json().catch(() => ({}));
          if (isCancelled?.()) return;
          if (res.ok && Array.isArray(data.items)) setMenuChartItems(data.items as MenuChartItem[]);
          break;
        }
        case 'inventory': {
          const res = await fetchWithTimeout('/api/inventory', {
            cache: 'no-store',
            headers: tenantHeaders(),
          });
          if (res.status === 401) {
            handleUnauthorized();
            return;
          }
          const data = await res.json().catch(() => ({}));
          if (isCancelled?.()) return;
          if (res.ok && Array.isArray(data.items)) setInventoryItems(data.items as InventoryRowWithPrice[]);
          break;
        }
        case 'purchase': {
          const res = await fetchWithTimeout('/api/purchase', {
            cache: 'no-store',
            headers: tenantHeaders(),
          });
          if (res.status === 401) {
            handleUnauthorized();
            return;
          }
          const data = await res.json().catch(() => ({}));
          if (isCancelled?.() || !res.ok) return;
          if (Array.isArray(data.itemList)) setStockItemList(data.itemList as StockItemCatalogEntry[]);
          if (Array.isArray(data.suppliers)) setSuppliers(data.suppliers as SupplierRecord[]);
          if (Array.isArray(data.purchaseOrders)) setPurchaseOrders(data.purchaseOrders as PurchaseOrderRecord[]);
          if (Array.isArray(data.purchaseInvoices)) {
            setPurchaseInvoices(data.purchaseInvoices as PurchaseInvoiceRecord[]);
          } else if (Array.isArray(data.invoices)) {
            setPurchaseInvoices(data.invoices as PurchaseInvoiceRecord[]);
          }
          if (Array.isArray(data.supplierPayments)) {
            setSupplierPayments(data.supplierPayments as SupplierPaymentRecord[]);
          } else if (Array.isArray(data.payments)) {
            setSupplierPayments(data.payments as SupplierPaymentRecord[]);
          }
          if (Array.isArray(data.purchaseReturns)) {
            setPurchaseReturns(data.purchaseReturns as PurchaseReturnRecord[]);
          } else if (Array.isArray(data.returns)) {
            setPurchaseReturns(data.returns as PurchaseReturnRecord[]);
          }
          if (Array.isArray(data.creditNotes)) setCreditNotes(data.creditNotes as SupplierCreditNoteRecord[]);
          break;
        }
        case 'audit':
        case 'outbox': {
          const res = await fetchWithTimeout('/api/audit-logs', {
            cache: 'no-store',
            headers: tenantHeaders(),
          });
          if (res.status === 401) {
            handleUnauthorized();
            return;
          }
          const data = await res.json().catch(() => ({}));
          if (isCancelled?.()) return;
          if (res.ok && Array.isArray(data.logs)) setAuditLogs(data.logs);
          break;
        }
        case 'finance': {
          const headers = tenantHeaders();
          const secret = workerSecretRef.current.trim();
          if (secret) headers['x-worker-secret'] = secret;
          const res = await fetchWithTimeout('/api/pms/ledger-summary?limit=25', { cache: 'no-store', headers });
          const data = (await res.json().catch(() => null)) as LedgerSummaryPayload | null;
          if (isCancelled?.()) return;
          if (res.ok && data) setLedgerSummary(data);
          break;
        }
        case 'messages': {
          const res = await fetchWithTimeout('/api/messages', {
            cache: 'no-store',
            headers: tenantHeaders(),
          });
          if (res.status === 401) {
            handleUnauthorized();
            return;
          }
          const data = await res.json().catch(() => ({}));
          if (isCancelled?.()) return;
          if (res.ok && Array.isArray(data.messages)) {
            setInternalMessages(data.messages as FloatingInternalMessage[]);
          }
          break;
        }
        default:
          break;
      }
    },
    [handleUnauthorized, loadSubscriptions, tenantHeaders]
  );

  const loadTabData = useCallback(
    (tab: AdminPageId, force = false) => {
      if (!force && loadedTabsRef.current.has(tab)) return;
      loadedTabsRef.current.add(tab);
      void runTabFetch(tab).catch(() => {
        // Ignore background fetch errors
      });
    },
    [runTabFetch]
  );

  const refreshActiveTabData = useCallback(() => {
    void loadUnits();
    void loadStaffUsers();
    if (isSuperAdmin) void loadSubscriptions();
    loadTabData(effectivePage, true);
  }, [loadUnits, loadStaffUsers, loadSubscriptions, isSuperAdmin, loadTabData, effectivePage]);

  useEffect(() => {
    if (!activeStaff) return;
    let cancelled = false;
    loadedTabsRef.current.clear();
    loadedTabsRef.current.add(effectivePage);

    const isCancelled = () => cancelled;
    queueMicrotask(() => {
      if (cancelled) return;
      const tasks: Array<Promise<void>> = [
        runTabFetch('rooms', isCancelled),
        runTabFetch('staff', isCancelled),
        runTabFetch('bookings', isCancelled),
      ];
      if (isSuperAdmin) {
        tasks.push(runTabFetch('tenants', isCancelled));
      }
      if (
        effectivePage !== 'rooms' &&
        effectivePage !== 'staff' &&
        effectivePage !== 'bookings' &&
        effectivePage !== 'tenants'
      ) {
        tasks.push(runTabFetch(effectivePage, isCancelled));
      }
      void Promise.allSettled(tasks);
    });

    return () => {
      cancelled = true;
    };
  }, [activeStaff, effectivePage, isSuperAdmin, activeTenantOverride, runTabFetch]);

  useEffect(() => {
    if (!isFolioDragging) return;
    const onMove = (e: PointerEvent) => {
      const start = folioDragStartRef.current;
      if (!start) return;
      setFolioOffset({
        x: start.originX + (e.clientX - start.pointerX),
        y: start.originY + (e.clientY - start.pointerY),
      });
    };
    const onUp = () => {
      folioDragStartRef.current = null;
      setIsFolioDragging(false);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [isFolioDragging]);

  useEffect(() => {
    if (!isFolioResizing) return;
    const onMove = (e: PointerEvent) => {
      const start = folioResizeStartRef.current;
      if (!start) return;
      const maxWidth = Math.max(320, window.innerWidth - 24);
      const maxHeight = Math.max(320, window.innerHeight - 24);
      setFolioSize({
        width: Math.min(maxWidth, Math.max(320, start.startWidth + (e.clientX - start.pointerX))),
        height: Math.min(maxHeight, Math.max(320, start.startHeight + (e.clientY - start.pointerY))),
      });
    };
    const onUp = () => {
      folioResizeStartRef.current = null;
      setIsFolioResizing(false);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [isFolioResizing]);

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

  const handleFolioResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.stopPropagation();
    const rect = folioDialogRef.current?.getBoundingClientRect();
    setIsFolioResizing(true);
    folioResizeStartRef.current = {
      pointerX: e.clientX,
      pointerY: e.clientY,
      startWidth: folioSize?.width ?? rect?.width ?? 576,
      startHeight: folioSize?.height ?? rect?.height ?? 360,
    };
  };

  const handlePickLedgerBooking = useCallback(async (booking: BookingRecord) => {
    setLedgerConfirmationBooking(booking);
    const ref = booking.bookingReference || booking.paymentReference;
    if (!ref) return;
    try {
      const res = await fetchWithTimeout(
        `/api/bookings?reference=${encodeURIComponent(ref)}`,
        { cache: 'no-store', headers: tenantHeaders() }
      );
      if (res.ok) {
        const data = await res.json();
        if (data.booking) {
          setLedgerConfirmationBooking(data.booking as BookingRecord);
        }
      }
    } catch {
      // Keep optimistic row selection
    }
  }, [tenantHeaders]);

  const handleStaffLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginMessage(null);
    setLoginSubmitting(true);
    const normalizedTenant = loginTenantId.trim() || DEFAULT_TENANT_ID;
    try {
      const res = await fetchWithTimeout('/api/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-tenant-id': normalizedTenant,
        },
        body: JSON.stringify({
          email: loginEmail,
          password: loginPassword,
          tenantId: normalizedTenant,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.user) {
        setLoginMessage(data.error || 'Invalid staff credentials or tenant scope.');
        setLoginSubmitting(false);
        return;
      }
      sessionExpiredHandledRef.current = false;
      const user = data.user as StaffUser;
      setActiveTenantOverride(normalizedTenant);
      try {
        window.sessionStorage.setItem(TENANT_CONTEXT_OVERRIDE_KEY, normalizedTenant);
      } catch {
        // Ignore
      }
      setActiveStaff(user);
      setActiveStaffSession(user);
      setActivePage('rooms');
      setLoginPassword('');
      setLoginSubmitting(false);
      await refreshMessengerData();
    } catch {
      setLoginMessage('Network error during sign-in.');
      setLoginSubmitting(false);
    }
  };

  const handlePasswordResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setResetNotice(null);
    setResetBusy(true);
    try {
      if (resetStep === 'REQUEST') {
        const res = await fetchWithTimeout('/api/auth/password-reset/request', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: resetEmail.trim().toLowerCase() }),
        });
        const data = await res.json();
        setResetNotice(data.message || 'If the account exists, a reset code has been sent.');
        setResetStep('VERIFY');
      } else {
        const res = await fetchWithTimeout('/api/auth/password-reset/confirm', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: resetEmail.trim().toLowerCase(),
            token: resetToken.trim(),
            newPassword: resetNewPassword,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          setResetNotice(data.error || 'Could not reset password.');
          return;
        }
        setLoginEmail(resetEmail.trim().toLowerCase());
        setResetToken('');
        setResetNewPassword('');
        setAuthMode('LOGIN');
        setLoginMessage('Password updated. Sign in with your new password.');
      }
    } catch {
      setResetNotice('Network error while processing password reset.');
    } finally {
      setResetBusy(false);
    }
  };

  const handleStaffLogout = async () => {
    try {
      await fetchWithTimeout('/api/auth/session', { method: 'DELETE' });
    } catch {
      // Ignore
    }
    sessionExpiredHandledRef.current = false;
    loadedTabsRef.current.clear();
    setActiveStaff(null);
    setSelectedBooking(null);
    setLedgerConfirmationBooking(null);
    setMyProfileOpen(false);
    setDuplicateAccountDialog(null);
    setSelectedSubInvite(null);
    clearStaffSession();
  };

  const handleSwitchTenantContext = (nextTenantId: string) => {
    const clean = nextTenantId.trim() || DEFAULT_TENANT_ID;
    setActiveTenantOverride(clean);
    try {
      window.sessionStorage.setItem(TENANT_CONTEXT_OVERRIDE_KEY, clean);
    } catch {
      // Ignore
    }
    loadedTabsRef.current.clear();
    setStaffNotice(`Switched active workspace tenant scope to ${clean}.`);
    setSubNotice(`Active tenant scope set to ${clean}.`);
    void loadUnits();
    void loadStaffUsers();
  };

  const handlePlanPresetChange = (nextPlan: SubscriptionPlan) => {
    setSubPlan(nextPlan);
    const preset = PLAN_LIMITS[nextPlan];
    setSubMaxRooms(String(preset.maxRooms));
    setSubMaxStaff(String(preset.maxStaff));
    setSubMaxBranches(String(preset.maxBranches));
  };

  const handleCreateSubscription = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSuperAdmin) return;
    setSubSubmitting(true);
    setSubError(null);
    setSubNotice(null);

    const branches = subBranchesText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const payload: TenantSubscriptionRecord = {
      tenantId:
        subTenantId.trim() ||
        `ten_${subPropertyName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
      propertyName: subPropertyName.trim(),
      slug: subPropertyName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      customDomain: subCustomDomain.trim() || undefined,
      contactEmail: subContactEmail.trim().toLowerCase(),
      plan: subPlan,
      status: subStatus,
      primaryCurrency: subCurrency,
      branches: branches.length > 0 ? branches : ['Main Branch'],
      maxRooms: Math.max(1, Number(subMaxRooms) || PLAN_LIMITS[subPlan].maxRooms),
      maxStaff: Math.max(1, Number(subMaxStaff) || PLAN_LIMITS[subPlan].maxStaff),
      maxBranches: Math.max(1, Number(subMaxBranches) || PLAN_LIMITS[subPlan].maxBranches),
      features: { ...subFeatures },
      billingCycleEnd: new Date(
        Date.now() + Math.max(7, Number(subBillingDays) || 30) * 86400000
      ).toISOString(),
      createdAt: new Date().toISOString(),
    };

    try {
      const res = await fetchWithTimeout('/api/tenants/subscriptions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...payload,
          billingDays: Math.max(7, Number(subBillingDays) || 30),
          ownerFullName: subOwnerName.trim() || undefined,
          ownerEmail: subOwnerEmail.trim().toLowerCase() || undefined,
          ownerPassword: subOwnerPassword || undefined,
        }),
      });
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSubError(data.error || `Failed to register subscription (${res.status}).`);
        return;
      }
      const saved: TenantSubscriptionRecord = data.subscription ?? payload;
      setSubscriptions((prev) => [saved, ...prev.filter((s) => s.tenantId !== saved.tenantId)]);
      setSelectedSubInvite(saved);
      setSubPropertyName('');
      setSubTenantId('');
      setSubCustomDomain('');
      setSubContactEmail('');
      setSubOwnerName('');
      setSubOwnerEmail('');
      setSubOwnerPassword('');
      setSubNotice(`Registered ${saved.propertyName} (${saved.tenantId}) on ${saved.plan}.`);
    } catch {
      setSubError('Network error while saving subscription.');
    } finally {
      setSubSubmitting(false);
    }
  };

  const handleToggleSubscriptionStatus = async (sub: TenantSubscriptionRecord) => {
    if (!isSuperAdmin) return;
    const nextStatus: SubscriptionStatus =
      sub.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
    setSubBusyId(sub.tenantId);
    setSubError(null);
    setSubNotice(null);

    try {
      const res = await fetchWithTimeout('/api/tenants/subscriptions', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenantId: sub.tenantId,
          status: nextStatus,
        }),
      });
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSubError(data.error || `Could not update status (${res.status}).`);
        return;
      }
      const updated: TenantSubscriptionRecord = data.subscription ?? {
        ...sub,
        status: nextStatus,
      };
      setSubscriptions((prev) =>
        prev.map((item) => (item.tenantId === sub.tenantId ? updated : item))
      );
      setSubNotice(`${sub.propertyName} is now ${nextStatus}.`);
    } catch {
      setSubError('Network error while toggling subscription status.');
    } finally {
      setSubBusyId(null);
    }
  };

  const handleExtendSubscriptionBilling = async (
    sub: TenantSubscriptionRecord,
    daysToAdd: number
  ) => {
    if (!isSuperAdmin) return;
    setSubBusyId(sub.tenantId);
    setSubError(null);
    setSubNotice(null);

    const baseTime = Date.parse(sub.billingCycleEnd);
    const anchor = Number.isFinite(baseTime) && baseTime > Date.now() ? baseTime : Date.now();
    const nextEnd = new Date(anchor + daysToAdd * 86400000).toISOString();

    try {
      const res = await fetchWithTimeout('/api/tenants/subscriptions', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenantId: sub.tenantId,
          status: 'ACTIVE',
          billingCycleEnd: nextEnd,
        }),
      });
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSubError(data.error || `Could not extend billing (${res.status}).`);
        return;
      }
      const updated: TenantSubscriptionRecord = data.subscription ?? {
        ...sub,
        status: 'ACTIVE',
        billingCycleEnd: nextEnd,
      };
      setSubscriptions((prev) =>
        prev.map((item) => (item.tenantId === sub.tenantId ? updated : item))
      );
      setSubNotice(`Extended ${sub.propertyName} by +${daysToAdd} days.`);
    } catch {
      setSubError('Network error while extending billing cycle.');
    } finally {
      setSubBusyId(null);
    }
  };

  const handleExportSubscriptionsCsv = () => {
    const header = [
      'tenantId',
      'propertyName',
      'slug',
      'customDomain',
      'contactEmail',
      'plan',
      'status',
      'primaryCurrency',
      'maxRooms',
      'maxStaff',
      'maxBranches',
      'billingCycleEnd',
    ];
    const rows = subscriptions.map((s) =>
      [
        s.tenantId,
        s.propertyName,
        s.slug,
        s.customDomain ?? '',
        s.contactEmail,
        s.plan,
        s.status,
        s.primaryCurrency,
        s.maxRooms,
        s.maxStaff,
        s.maxBranches,
        s.billingCycleEnd,
      ]
        .map((v) => `"${String(v).replace(/"/g, '""')}"`)
        .join(',')
    );
    const blob = new Blob([[header.join(','), ...rows].join('\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `abmato-subscriptions-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const openMyProfileModal = () => {
    if (!activeStaff) return;
    setMyProfileName(activeStaff.fullName);
    setMyProfileEmail(activeStaff.email);
    setMyNewPassword('');
    setMyConfirmPassword('');
    setMyProfileNotice(null);
    setMyProfileError(null);
    setMyProfileTab('PROFILE');
    setMyProfileOpen(true);
  };

  const handleSaveMyProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeStaff) return;
    setMyProfileError(null);
    setMyProfileNotice(null);
    setMyProfileBusy(true);

    const nextName = myProfileName.trim();
    const nextEmail = myProfileEmail.trim().toLowerCase();

    try {
      const res = await fetchWithTimeout('/api/staff', {
        method: 'PATCH',
        headers: tenantHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          id: activeStaff.id,
          userId: activeStaff.id,
          targetEmail: activeStaff.email,
          action: 'UPDATE_PROFILE',
          fullName: nextName,
          email: nextEmail,
          role: activeStaff.role,
          location: activeStaff.location,
          isActive: activeStaff.isActive !== false,
        }),
      });
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMyProfileError(data.error || `Could not update profile (${res.status}).`);
        return;
      }

      const updatedUser: StaffUser = {
        ...activeStaff,
        ...(data.user ?? {}),
        fullName: nextName,
        email: nextEmail,
      };
      setActiveStaff(updatedUser);
      setActiveStaffSession(updatedUser);
      setStaffUsers((prev) =>
        prev.map((u) => (u.id === updatedUser.id ? { ...u, ...updatedUser } : u))
      );
      setMyProfileNotice('Your profile has been updated.');
    } catch {
      setMyProfileError('Network error while updating your profile.');
    } finally {
      setMyProfileBusy(false);
    }
  };

  const handleChangeMyPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeStaff) return;
    setMyProfileError(null);
    setMyProfileNotice(null);

    if (myNewPassword.length < 8) {
      setMyProfileError('Password must be at least 8 characters long.');
      return;
    }
    if (myNewPassword !== myConfirmPassword) {
      setMyProfileError('New password and confirmation do not match.');
      return;
    }

    setMyProfileBusy(true);
    try {
      const res = await fetchWithTimeout('/api/staff', {
        method: 'PATCH',
        headers: tenantHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          id: activeStaff.id,
          userId: activeStaff.id,
          targetEmail: activeStaff.email,
          action: 'CHANGE_PASSWORD',
          password: myNewPassword,
        }),
      });
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMyProfileError(data.error || `Could not change password (${res.status}).`);
        return;
      }
      setMyNewPassword('');
      setMyConfirmPassword('');
      setMyProfileNotice('Your password has been updated.');
    } catch {
      setMyProfileError('Network error while updating your password.');
    } finally {
      setMyProfileBusy(false);
    }
  };

  const openEditStaff = useCallback(
    (user: StaffUser) => {
      setEditingStaff(user);
      setEditStaffName(user.fullName);
      setEditStaffEmail(user.email);
      setEditStaffRole(user.role);
      setEditStaffLocation((user.location as LocationName | 'ALL') || branchLocations[0] || 'Abuja');
      setEditStaffActive(user.isActive !== false);
      setStaffError(null);
      setStaffNotice(null);
    },
    [branchLocations]
  );

  const handleCreateStaffUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSuperAdmin || !activeStaff) return;
    setStaffError(null);
    setStaffNotice(null);

    if (staffQuotaReached && activeSubscriptionPlan) {
      setStaffError(
        `Plan limit reached (${staffUsers.length}/${activeSubscriptionPlan.maxStaff} staff on ${activeSubscriptionPlan.plan}). Upgrade the tenant plan under Property Subscriptions & SaaS.`
      );
      return;
    }

    setCreatingStaff(true);
    const trimmedName = newStaffName.trim();
    const normalizedEmail = newStaffEmail.trim().toLowerCase();
    try {
      const res = await fetchWithTimeout('/api/staff', {
        method: 'POST',
        headers: tenantHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          fullName: trimmedName,
          email: normalizedEmail,
          password: newStaffPassword,
          role: newStaffRole,
          location: newStaffLocation,
          isActive: true,
        }),
      });
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (res.status === 409) {
        const matchedExisting =
          (data.existingUser as Partial<StaffUser> | undefined) ??
          staffUsers.find(
            (u) =>
              u.email.toLowerCase() === normalizedEmail ||
              u.fullName.trim().toLowerCase() === trimmedName.toLowerCase()
          ) ??
          null;
        setDuplicateAccountDialog({
          email: normalizedEmail,
          fullName: trimmedName,
          conflictField: data.conflictField === 'fullName' ? 'fullName' : 'email',
          message:
            data.error ||
            `A staff account for ${trimmedName || normalizedEmail} already exists in this tenant.`,
          existingUser: matchedExisting,
        });
        return;
      }
      if (!res.ok) {
        setStaffError(data.error || `Failed to create staff account (${res.status}).`);
        return;
      }
      if (data.user) {
        setStaffUsers((prev) => [data.user as StaffUser, ...prev.filter((u) => u.id !== data.user.id)]);
      }
      setNewStaffName('');
      setNewStaffEmail('');
      setNewStaffPassword('');
      setStaffNotice(`Created account for ${data.user?.email ?? 'staff user'}.`);
      void loadStaffUsers();
    } catch {
      setStaffError('Timed out or network error while creating staff account.');
    } finally {
      setCreatingStaff(false);
    }
  };

  const handleUpdateStaffProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSuperAdmin || !activeStaff || !editingStaff) return;
    setStaffError(null);
    setStaffNotice(null);
    setUpdatingStaff(true);
    const targetId = editingStaff.id;
    const nextEmail = editStaffEmail.trim().toLowerCase();
    try {
      const res = await fetchWithTimeout('/api/staff', {
        method: 'PATCH',
        headers: tenantHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          id: targetId,
          userId: targetId,
          targetEmail: editingStaff.email,
          action: 'UPDATE_PROFILE',
          fullName: editStaffName.trim(),
          email: nextEmail,
          role: editStaffRole,
          location: editStaffLocation,
          isActive: editStaffActive,
        }),
      });
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (res.status === 409) {
        setDuplicateAccountDialog({
          email: nextEmail,
          fullName: editStaffName.trim(),
          conflictField: 'email',
          message:
            data.error ||
            `Another staff account already uses ${nextEmail} in this tenant.`,
          existingUser: (data.existingUser as Partial<StaffUser> | undefined) ?? null,
        });
        return;
      }
      if (!res.ok) {
        setStaffError(data.error || `Failed to update profile (${res.status}).`);
        return;
      }
      setStaffUsers((prev) =>
        prev.map((u) =>
          u.id === targetId
            ? {
                ...u,
                ...(data.user ?? {}),
                fullName: editStaffName.trim(),
                email: nextEmail,
                role: editStaffRole,
                location: editStaffLocation,
                isActive: editStaffActive,
              }
            : u
        )
      );
      setEditingStaff(null);
      setStaffNotice(`Updated profile for ${nextEmail}.`);
      void loadStaffUsers();
    } catch {
      setStaffError('Timed out or network error while updating profile.');
    } finally {
      setUpdatingStaff(false);
    }
  };

  const handleAdminChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSuperAdmin || !activeStaff || !passwordTargetUser) return;
    setStaffError(null);
    setStaffNotice(null);
    setPasswordBusy(true);
    try {
      const res = await fetchWithTimeout('/api/staff', {
        method: 'PATCH',
        headers: tenantHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          id: passwordTargetUser.id,
          userId: passwordTargetUser.id,
          targetEmail: passwordTargetUser.email,
          action: 'CHANGE_PASSWORD',
          password: nextStaffPassword,
        }),
      });
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStaffError(data.error || `Failed to change password (${res.status}).`);
        return;
      }
      setPasswordTargetUser(null);
      setNextStaffPassword('');
      setStaffNotice(`Password updated for ${passwordTargetUser.email}.`);
    } catch {
      setStaffError('Timed out or network error while updating password.');
    } finally {
      setPasswordBusy(false);
    }
  };

  const handleDeleteStaffUser = async (user: StaffUser) => {
    if (!isSuperAdmin || !activeStaff) return;
    if (user.email.toLowerCase() === activeStaff.email.toLowerCase()) {
      setStaffError('You cannot delete the currently signed-in Super Admin account.');
      return;
    }
    if (!window.confirm(`Delete staff account ${user.email}? This cannot be undone.`)) return;
    setStaffError(null);
    setStaffNotice(null);
    setDeletingStaffId(user.id);
    try {
      const params = new URLSearchParams({ id: user.id });
      const res = await fetchWithTimeout(`/api/staff?${params.toString()}`, {
        method: 'DELETE',
        headers: tenantHeaders(),
      });
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStaffError(data.error || `Failed to delete user (${res.status}).`);
        return;
      }
      setStaffUsers((prev) => prev.filter((u) => u.id !== user.id));
      setStaffNotice(`Deleted ${user.email}.`);
      void loadStaffUsers();
    } catch {
      setStaffError('Timed out or network error while deleting user.');
    } finally {
      setDeletingStaffId(null);
    }
  };

  const handleEvaluateRestrictions = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetUnit =
      units.find((u) => effectiveLocationFilter === 'All' || u.location === effectiveLocationFilter) ??
      units[0];
    const params = new URLSearchParams({
      unitId: targetUnit?.id ?? 'abm-abj-101',
      checkIn: restrictionCheckIn,
      checkOut: restrictionCheckOut,
      minNights: restrictionMinNights,
      cta: String(restrictionCta),
      ctd: String(restrictionCtd),
    });
    const res = await fetchWithTimeout(`/api/pms/restrictions?${params.toString()}`, {
      cache: 'no-store',
      headers: tenantHeaders(),
    });
    setRestrictionResult(JSON.stringify(await res.json(), null, 2));
  };

  const handleRunChannelSync = async () => {
    const headers = tenantHeaders({ 'Content-Type': 'application/json' });
    const secret = workerSecretRef.current.trim();
    if (secret) headers['x-worker-secret'] = secret;
    const res = await fetchWithTimeout('/api/pms/channels/sync', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        provider: channelProvider,
        location: effectiveLocationFilter === 'All' ? branchLocations[0] ?? 'Abuja' : effectiveLocationFilter,
      }),
    });
    const data = await res.json();
    setChannelSyncNotice(res.ok ? JSON.stringify(data) : data.error || 'Sync failed.');
  };

  const handleRunWorkerEndpoint = async (endpoint: '/api/pms/reconcile' | '/api/pms/outbox/dispatch') => {
    const headers = tenantHeaders({ 'Content-Type': 'application/json' });
    const secret = workerSecretRef.current.trim();
    if (secret) headers['x-worker-secret'] = secret;
    const res = await fetchWithTimeout(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(
        endpoint === '/api/pms/reconcile' ? { limit: 100, dryRun: false } : { limit: 50, maxAttempts: 5 }
      ),
    });
    setWorkerNotice(JSON.stringify(await res.json(), null, 2));
    void loadLedgerSummary();
  };

  const handleIssueRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    const headers = tenantHeaders({ 'Content-Type': 'application/json' });
    const secret = workerSecretRef.current.trim();
    if (secret) headers['x-worker-secret'] = secret;
    const res = await fetchWithTimeout('/api/pms/folios/refund', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        bookingReference: refundBookingRef.trim().toUpperCase(),
        amountNGN: Number(refundAmountNGN) || 0,
        reason: refundReason.trim() || 'Guest refund',
      }),
    });
    setWorkerNotice(JSON.stringify(await res.json(), null, 2));
    void loadLedgerSummary();
  };

  const resetMenuForm = () => {
    setEditingMenuId(null);
    setMenuName('');
    setMenuDepartment('Kitchen');
    setMenuPriceNGN('10000');
    setMenuDescription('');
    setMenuAvailable(true);
  };

  const handleSaveMenuItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageMenuChart || !activeStaff) return;
    setMenuNotice(null);
    const method = editingMenuId ? 'PATCH' : 'POST';
    const res = await fetchWithTimeout('/api/menu-chart', {
      method,
      headers: tenantHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        ...(editingMenuId ? { id: editingMenuId } : {}),
        name: menuName.trim(),
        department: menuDepartment,
        priceNGN: Math.max(0, Math.round(Number(menuPriceNGN) || 0)),
        description: menuDescription.trim(),
        isAvailable: menuAvailable,
      }),
    });
    if (res.status === 401) {
      handleUnauthorized();
      return;
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setMenuNotice(data.error || 'Could not save menu item.');
      return;
    }
    resetMenuForm();
    setMenuNotice(editingMenuId ? 'Updated menu item.' : 'Created menu item.');
    void loadMenuChart();
  };

  const handleDeleteMenuItem = async (item: MenuChartItem) => {
    if (!canManageMenuChart || !activeStaff) return;
    if (!window.confirm(`Delete "${item.name}" from Menu Chart?`)) return;
    setMenuBusyId(item.id);
    setMenuNotice(null);
    try {
      const params = new URLSearchParams({ id: item.id });
      const res = await fetchWithTimeout(`/api/menu-chart?${params.toString()}`, {
        method: 'DELETE',
        headers: tenantHeaders(),
      });
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMenuNotice(data.error || 'Could not delete menu item.');
        return;
      }
      if (editingMenuId === item.id) resetMenuForm();
      setMenuChartItems((prev) => prev.filter((m) => m.id !== item.id));
      setMenuNotice(`Deleted "${item.name}".`);
      void loadMenuChart();
    } finally {
      setMenuBusyId(null);
    }
  };

  const handleServiceStatusChange = async (
    requestId: string,
    nextStatus: 'RECEIVED' | 'PREPARING' | 'DELIVERED'
  ) => {
    if (trafficMode === 'HOLD') {
      setServiceStatusMsg('Dispatch paused (HOLD).');
      return;
    }
    const res = await fetchWithTimeout('/api/service-requests', {
      method: 'PATCH',
      headers: tenantHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ requestId, status: nextStatus }),
    });
    if (res.status === 401) {
      handleUnauthorized();
      return;
    }
    if (res.ok) {
      setServiceRequests((prev) =>
        prev.map((r) => (r.requestId === requestId ? { ...r, status: nextStatus } : r))
      );
      setServiceStatusMsg(`Updated ${requestId} to ${nextStatus}.`);
    }
  };

  const resetRoomForm = () => {
    setEditingUnitId(null);
    setNewRoomName('');
    setNewUnitCode('');
    setNewCategory('Hotel Suite');
    setNewNightlyRateNGN('50000');
  };

  const openEditRoom = (unit: PropertyUnit) => {
    setEditingUnitId(unit.id);
    setNewLocation(unit.location);
    setNewApartmentName(unit.apartmentName || `Abmato ${unit.location}`);
    setNewUnitCode(unit.unitCode);
    setNewRoomName(unit.name);
    setNewCategory(unit.category);
    setNewNightlyRateNGN(String(unit.nightlyRateNGN));
    setUnitStatusMsg(
      `Editing ${unit.unitCode} — update fields above and click Update Room.`
    );
    roomFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const handleAddOrUpdateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEditRoomOrUnitPrice || !activeStaff) return;
    if (!editingUnitId && roomQuotaReached && activeSubscriptionPlan) {
      setUnitStatusMsg(
        `Room quota reached (${units.length}/${activeSubscriptionPlan.maxRooms} on ${activeSubscriptionPlan.plan}).`
      );
      return;
    }
    const rawRate = Number(newNightlyRateNGN);
    if (!newRoomName.trim() || !newUnitCode.trim() || !rawRate || rawRate <= 0) return;
    const discountPct = canEditDiscount ? Math.min(100, Math.max(0, Number(discountPercent) || 0)) : 0;
    const effectiveRateNGN = Math.max(1, Math.round(rawRate * (1 - discountPct / 100)));
    const targetRoomLoc: LocationName = hasAllLocationAccess
      ? newLocation
      : assignedBranch ?? branchLocations[0] ?? 'Abuja';

    const res = await fetchWithTimeout('/api/properties', {
      method: 'POST',
      headers: tenantHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        ...(editingUnitId ? { id: editingUnitId } : {}),
        location: targetRoomLoc,
        apartmentName: newApartmentName.trim() || `Abmato ${targetRoomLoc}`,
        name: newRoomName.trim(),
        unitCode: newUnitCode.trim().toUpperCase(),
        category: newCategory,
        nightlyRateNGN: effectiveRateNGN,
      }),
    });
    if (res.status === 401) {
      handleUnauthorized();
      return;
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setUnitStatusMsg(data.error || 'Could not save room.');
      return;
    }
    const wasEditing = Boolean(editingUnitId);
    resetRoomForm();
    void loadUnits();
    setUnitStatusMsg(
      `${wasEditing ? 'Updated' : 'Saved'} ${newUnitCode.trim().toUpperCase()} at NGN ${effectiveRateNGN.toLocaleString()}/night.`
    );
  };

  const handleDeleteRoom = async (unit: PropertyUnit) => {
    if (!canEditRoomOrUnitPrice || !activeStaff) return;
    if (!window.confirm(`Delete room "${unit.name}" (${unit.unitCode})?`)) return;
    setUnitBusyId(unit.id);
    setUnitStatusMsg(null);
    try {
      const params = new URLSearchParams({
        id: unit.id,
        unitCode: unit.unitCode,
        location: unit.location,
      });
      const res = await fetchWithTimeout(`/api/properties?${params.toString()}`, {
        method: 'DELETE',
        headers: tenantHeaders(),
      });
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setUnitStatusMsg(data.error || 'Could not delete room.');
        return;
      }
      if (editingUnitId === unit.id) resetRoomForm();
      setUnits((prev) => prev.filter((u) => u.id !== unit.id));
      setUnitStatusMsg(`Deleted ${unit.unitCode}.`);
      void loadUnits();
    } finally {
      setUnitBusyId(null);
    }
  };

  const handleSaveFxRates = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetchWithTimeout('/api/currencies', {
      method: 'PATCH',
      headers: tenantHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        ngnPerUsd: Number(ngnPerUsd),
        ngnPerEur: Number(ngnPerEur),
        ngnPerGbp: Number(ngnPerGbp),
      }),
    });
    if (res.status === 401) {
      handleUnauthorized();
      return;
    }
    setFxMessage(res.ok ? 'FX rates updated.' : 'Could not update FX rates.');
  };

  const handleReservationLifecycleAction = async (
    bookingReference: string,
    nextStatus: ReservationLifecycleStatus
  ) => {
    setBookingActionMsg(null);
    setBookingActionError(null);
    setBookingBusyRef(bookingReference);

    const apiAction =
      nextStatus === 'CANCELLED'
        ? 'CANCEL'
        : nextStatus === 'COMPLETED'
        ? 'COMPLETE'
        : nextStatus === 'CONFIRMED'
        ? 'CONFIRM'
        : nextStatus === 'CHECKED_IN'
        ? 'CHECK_IN'
        : undefined;

    try {
      const res = await fetchWithTimeout(
        `/api/bookings/${encodeURIComponent(bookingReference)}`,
        {
          method: 'PATCH',
          cache: 'no-store',
          headers: tenantHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify(
            apiAction ? { action: apiAction } : { status: nextStatus }
          ),
        }
      );
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBookingActionError(
          data.error || `Failed to update ${bookingReference} (${res.status}).`
        );
        return;
      }

      const persistedStatus: ReservationLifecycleStatus =
        data.booking?.status ?? data.status ?? nextStatus;

      setBookings((prev) =>
        prev.map((b) =>
          b.bookingReference === bookingReference
            ? { ...b, status: persistedStatus }
            : b
        )
      );
      setLedgerConfirmationBooking((prev) =>
        prev && prev.bookingReference === bookingReference
          ? { ...prev, status: persistedStatus }
          : prev
      );
      setBookingActionMsg(
        data.alreadyCheckedIn
          ? `${bookingReference} is already checked in.`
          : `Updated ${bookingReference} to ${persistedStatus}.`
      );
    } catch {
      setBookingActionError(
        `Network error updating ${bookingReference}. Nothing was saved.`
      );
    } finally {
      setBookingBusyRef(null);
    }
  };

  const handleSelectConfigRole = (role: Exclude<StaffRole, 'SUPER_ADMIN'>) => {
    const nextMatrix: Record<StaffRole, RbacPermission[]> = {
      ...roleMatrix,
      [selectedConfigRole]: [...draftPermissions],
    };
    setRoleMatrix(nextMatrix);
    writeStoredRoleMatrix(nextMatrix);
    setSelectedConfigRole(role);
    setDraftPermissions([...(nextMatrix[role] ?? [])]);
  };

  const handleToggleDraftPermission = (perm: RbacPermission) => {
    const exists = draftPermissions.includes(perm);
    const nextDraft = exists ? draftPermissions.filter((p) => p !== perm) : [...draftPermissions, perm];
    setDraftPermissions(nextDraft);
    setRoleMatrix((prev) => {
      const next = { ...prev, [selectedConfigRole]: nextDraft };
      writeStoredRoleMatrix(next);
      return next;
    });
  };

  const handleSaveRolePermissions = async (e: React.FormEvent) => {
    e.preventDefault();
    if (activeStaff?.role !== 'SUPER_ADMIN') return;
    const updated: Record<StaffRole, RbacPermission[]> = {
      ...roleMatrix,
      [selectedConfigRole]: [...draftPermissions],
    };
    setRoleMatrix(updated);
    writeStoredRoleMatrix(updated);
    const res = await fetchWithTimeout('/api/permissions', {
      method: 'PATCH',
      headers: tenantHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        role: selectedConfigRole,
        permissions: draftPermissions,
      }),
    });
    if (res.status === 401) {
      handleUnauthorized();
      return;
    }
    const data = await res.json().catch(() => ({}));
    setPermissionMessage(
      res.ok
        ? data.message || `Saved permissions for ${selectedConfigRole}.`
        : data.error || 'Could not save permissions.'
    );
  };

  const filteredSubscriptions = useMemo(() => {
    return subscriptions.filter((s) => {
      if (subPlanFilter !== 'ALL' && s.plan !== subPlanFilter) return false;
      if (subStatusFilter !== 'ALL' && s.status !== subStatusFilter) return false;
      if (subSearch.trim()) {
        const q = subSearch.trim().toLowerCase();
        return `${s.tenantId} ${s.propertyName} ${s.slug} ${s.contactEmail} ${s.customDomain ?? ''}`
          .toLowerCase()
          .includes(q);
      }
      return true;
    });
  }, [subscriptions, subPlanFilter, subStatusFilter, subSearch]);

  const filteredBookings = useMemo(() => {
    return bookings.filter((item) => {
      if (gatewayFilter !== 'All' && item.gateway !== gatewayFilter) return false;
      if (effectiveLocationFilter !== 'All' && item.unit.location !== effectiveLocationFilter) return false;
      if (bookingStatusFilter !== 'All' && item.status !== bookingStatusFilter) return false;
      if (searchTerm.trim()) {
        const q = searchTerm.trim().toLowerCase();
        return `${item.bookingReference} ${item.paymentReference} ${item.guest.fullName} ${item.guest.email} ${item.unit.name} ${item.unit.unitCode}`
          .toLowerCase()
          .includes(q);
      }
      return true;
    });
  }, [bookings, gatewayFilter, effectiveLocationFilter, bookingStatusFilter, searchTerm]);

  const activeLedgerBooking = useMemo(() => {
    if (ledgerConfirmationBooking) {
      return (
        filteredBookings.find(
          (b) => b.bookingReference === ledgerConfirmationBooking.bookingReference
        ) ?? ledgerConfirmationBooking
      );
    }
    return filteredBookings[0] ?? null;
  }, [ledgerConfirmationBooking, filteredBookings]);

  const filteredPaymentLogs = useMemo(
    () =>
      paymentLogs.filter(
        (p) =>
          (paymentSourceFilter === 'All' || p.source === paymentSourceFilter) &&
          (paymentStatusFilter === 'All' || p.status === paymentStatusFilter)
      ),
    [paymentLogs, paymentSourceFilter, paymentStatusFilter]
  );

  const filteredServiceRequests = useMemo(
    () =>
      serviceRequests.filter(
        (r) =>
          (effectiveLocationFilter === 'All' || r.location === effectiveLocationFilter) &&
          (departmentFilter === 'All' || r.department === departmentFilter)
      ),
    [serviceRequests, effectiveLocationFilter, departmentFilter]
  );

  const filteredInventory = useMemo(
    () =>
      inventoryItems.filter(
        (i) => effectiveLocationFilter === 'All' || i.location === effectiveLocationFilter
      ),
    [inventoryItems, effectiveLocationFilter]
  );

  const filteredUnits = useMemo(
    () =>
      units.filter(
        (u) => effectiveLocationFilter === 'All' || u.location === effectiveLocationFilter
      ),
    [units, effectiveLocationFilter]
  );

  const filteredAuditLogs = useMemo(
    () =>
      auditLogs.filter(
        (l) => auditActionFilter === 'ALL' || l.action.toUpperCase() === auditActionFilter.toUpperCase()
      ),
    [auditLogs, auditActionFilter]
  );

  const filteredInternalMessages = useMemo(
    () =>
      internalMessages.filter(
        (m) =>
          chatUserFilter === 'all' ||
          m.senderEmail.toLowerCase() === chatUserFilter.toLowerCase() ||
          m.recipientEmail.toLowerCase() === chatUserFilter.toLowerCase()
      ),
    [internalMessages, chatUserFilter]
  );

  const totalRevenueNGN = useMemo(
    () =>
      filteredBookings
        .filter(
          (b) =>
            b.status === 'CONFIRMED' ||
            b.status === 'CHECKED_IN' ||
            b.status === 'COMPLETED'
        )
        .reduce((sum, b) => sum + b.quote.totalAmountNGN, 0),
    [filteredBookings]
  );

  const totalExpensePaidNGN = useMemo(
    () => supplierPayments.reduce((sum, p) => sum + p.amountNGN, 0),
    [supplierPayments]
  );

  const netOperatingNGN = totalRevenueNGN - totalExpensePaidNGN;
  const totalNights = useMemo(
    () => filteredBookings.reduce((sum, b) => sum + b.quote.nights, 0),
    [filteredBookings]
  );

  const effectiveScheduleUnitId = useMemo(() => {
    if (scheduleUnitId && filteredUnits.some((u) => u.id === scheduleUnitId)) return scheduleUnitId;
    return filteredUnits[0]?.id ?? '';
  }, [scheduleUnitId, filteredUnits]);

  const getEffectiveNightlyRateNGN = useCallback(
    (unit: PropertyUnit, targetDate: string) => {
      const rule = rateSchedules.find((r) => {
        const sameUnit =
          r.unitId === unit.id ||
          (r.unitCode.toUpperCase() === unit.unitCode.toUpperCase() && r.location === unit.location);
        return sameUnit && targetDate >= r.startDate && targetDate <= (r.endDate || r.startDate);
      });
      return { rateNGN: rule ? rule.scheduledRateNGN : unit.nightlyRateNGN, activeRule: rule ?? null };
    },
    [rateSchedules]
  );

  const handleSaveRateSchedule = (e: React.FormEvent) => {
    e.preventDefault();
    const targetUnit = units.find((u) => u.id === effectiveScheduleUnitId) ?? filteredUnits[0];
    const parsedRate = Number(scheduleRateNGN);
    if (!targetUnit || !scheduleStartDate || !Number.isFinite(parsedRate) || parsedRate <= 0) return;
    const rule: ScheduledRoomRateRule = {
      id: `SCH-${nextSeq()}`,
      unitId: targetUnit.id,
      unitCode: targetUnit.unitCode,
      unitName: targetUnit.name,
      location: targetUnit.location,
      startDate: scheduleStartDate,
      endDate: scheduleEndDate >= scheduleStartDate ? scheduleEndDate : scheduleStartDate,
      scheduledRateNGN: Math.round(parsedRate),
      label: scheduleLabel.trim() || 'Scheduled Rate',
    };
    setRateSchedules((prev) => {
      const next = [rule, ...prev];
      writeStoredRateSchedules(next);
      return next;
    });
    setScheduleNotice(`Scheduled ${targetUnit.unitCode}.`);
  };

  const folioServiceRequests = useMemo(() => {
    if (!selectedBooking) return [];
    const guestLower = selectedBooking.guest.fullName.trim().toLowerCase();
    const unitNorm = normalizeToken(selectedBooking.unit.name);
    const refUpper = selectedBooking.bookingReference.trim().toUpperCase();
    return serviceRequests.filter(
      (req) =>
        req.bookingReference?.trim().toUpperCase() === refUpper ||
        (req.location === selectedBooking.unit.location &&
          (req.guestName.trim().toLowerCase() === guestLower ||
            normalizeToken(req.roomOrApartment).includes(unitNorm)))
    );
  }, [selectedBooking, serviceRequests]);

  const folioServiceTotalNGN = useMemo(
    () =>
      folioServiceRequests
        .filter((r) => r.paymentMode !== 'PAID_UPFRONT' && r.billedToGuestBill !== false)
        .reduce((sum, r) => sum + (r.estimatedTotalNGN || 0), 0),
    [folioServiceRequests]
  );

  const folioPaidUpfrontTotalNGN = useMemo(
    () =>
      folioServiceRequests
        .filter((r) => r.paymentMode === 'PAID_UPFRONT' || r.billedToGuestBill === false)
        .reduce((sum, r) => sum + (r.estimatedTotalNGN || 0), 0),
    [folioServiceRequests]
  );

  const openFolioTicketsCount = useMemo(
    () => folioServiceRequests.filter((r) => r.status !== 'DELIVERED').length,
    [folioServiceRequests]
  );

  const handleCopyFolioSummary = async () => {
    if (!selectedBooking) return;
    try {
      await navigator.clipboard.writeText(
        `${selectedBooking.bookingReference} — ${selectedBooking.guest.fullName}`
      );
      setFolioCopiedMsg('Folio summary copied.');
    } catch {
      setFolioCopiedMsg('Unable to copy.');
    }
  };

  const currentPageMeta = useMemo(
    () => ADMIN_PAGE_DEFINITIONS.find((p) => p.id === effectivePage) ?? ADMIN_PAGE_DEFINITIONS[0],
    [effectivePage]
  );

  if (!sessionChecked) {
    return (
      <div className="min-h-screen bg-[#f9f8f6] text-stone-900 flex flex-col">
        <Navbar currency={currency} onCurrencyChange={setCurrency} bookingCount={0} onOpenBookingsModal={() => {}} />
        <main className="flex-1 flex items-center justify-center p-6">
          <p className="text-sm text-stone-500">Verifying staff session...</p>
        </main>
      </div>
    );
  }

  if (!activeStaff) {
    return (
      <div className="min-h-screen bg-[#f9f8f6] text-stone-900 flex flex-col">
        <Navbar currency={currency} onCurrencyChange={setCurrency} bookingCount={0} onOpenBookingsModal={() => {}} />
        <main className="flex-1 flex items-center justify-center px-4 py-12">
          {authMode === 'LOGIN' ? (
            <form onSubmit={handleStaffLogin} className="bg-white border rounded-xl max-w-md w-full p-7 shadow-lg space-y-4">
              <div>
                <p className="text-[10px] uppercase tracking-[0.2em] text-[#dfa974] font-bold">Tenant-Scoped PMS Auth</p>
                <h1 className="font-serif text-2xl font-bold mt-1">Staff Sign-In Required</h1>
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-600 mb-1">Tenant / Property ID</label>
                <input
                  type="text"
                  value={loginTenantId}
                  onChange={(e) => setLoginTenantId(e.target.value)}
                  placeholder={DEFAULT_TENANT_ID}
                  required
                  className="w-full border rounded px-3 py-2 text-sm font-mono"
                />
              </div>
              <input type="email" value={loginEmail} onChange={(e) => setLoginEmail(e.target.value)} placeholder="Staff Email" required className="w-full border rounded px-3 py-2 text-sm" />
              <input type="password" value={loginPassword} onChange={(e) => setLoginPassword(e.target.value)} placeholder="Password" required className="w-full border rounded px-3 py-2 text-sm" />
              {loginMessage ? <p className="text-xs text-red-700">{loginMessage}</p> : null}
              <button type="submit" disabled={loginSubmitting} className="w-full bg-[#19191a] text-white text-xs font-semibold uppercase py-3 rounded cursor-pointer">
                {loginSubmitting ? 'Signing In...' : 'Sign In to Admin Portal'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthMode('FORGOT');
                  setResetStep('REQUEST');
                  setResetNotice(null);
                  setResetEmail(loginEmail);
                }}
                className="w-full text-xs text-stone-600 underline cursor-pointer"
              >
                Forgot password?
              </button>
            </form>
          ) : (
            <form onSubmit={handlePasswordResetSubmit} className="bg-white border rounded-xl max-w-md w-full p-7 shadow-lg space-y-4">
              <h1 className="font-serif text-2xl font-bold">Reset Staff Password</h1>
              <input
                type="email"
                value={resetEmail}
                onChange={(e) => setResetEmail(e.target.value)}
                placeholder="Staff Email"
                required
                className="w-full border rounded px-3 py-2 text-sm"
              />
              {resetStep === 'VERIFY' && (
                <>
                  <input
                    type="text"
                    value={resetToken}
                    onChange={(e) => setResetToken(e.target.value)}
                    placeholder="Reset token / OTP"
                    required
                    className="w-full border rounded px-3 py-2 text-sm"
                  />
                  <input
                    type="password"
                    value={resetNewPassword}
                    onChange={(e) => setResetNewPassword(e.target.value)}
                    placeholder="New password (8+ chars)"
                    minLength={8}
                    required
                    className="w-full border rounded px-3 py-2 text-sm"
                  />
                </>
              )}
              {resetNotice ? <p className="text-xs text-stone-700">{resetNotice}</p> : null}
              <button type="submit" disabled={resetBusy} className="w-full bg-[#19191a] text-white text-xs font-semibold uppercase py-3 rounded cursor-pointer disabled:opacity-50">
                {resetBusy
                  ? 'Please wait...'
                  : resetStep === 'REQUEST'
                  ? 'Send Reset Code'
                  : 'Save New Password'}
              </button>
              <button
                type="button"
                onClick={() => setAuthMode('LOGIN')}
                className="w-full text-xs text-stone-600 underline cursor-pointer"
              >
                Back to Sign In
              </button>
            </form>
          )}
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
          setActivePage('bookings');
          if (filteredBookings.length > 0) {
            setSelectedBooking(filteredBookings[0]);
            setLedgerConfirmationBooking(filteredBookings[0]);
          }
        }}
      />

      <div className="max-w-[90rem] mx-auto px-4 sm:px-6 lg:px-8 py-8 w-full flex-1 flex flex-col lg:flex-row gap-6 items-start">
        <aside className="w-full lg:w-72 shrink-0 bg-white border rounded-xl overflow-hidden lg:sticky lg:top-24">
          <div className="bg-[#19191a] text-white px-4 py-3.5 flex items-center justify-between">
            <div>
              <p className="text-[10px] uppercase tracking-[0.2em] text-[#dfa974] font-bold">Abmato PMS Sidebar</p>
              <p className="font-serif text-sm font-bold">
                {hasAllLocationAccess ? `All Branches · ${activeTenantOverride}` : assignedBranch}
              </p>
            </div>
            <button type="button" onClick={() => setSidebarOpen((p) => !p)} className="lg:hidden text-xs px-2 py-1 rounded bg-stone-800">
              {sidebarOpen ? 'Hide' : 'Pages'}
            </button>
          </div>
          {sidebarOpen && (
            <nav className="p-2.5 space-y-1">
              {sidebarPages.map((page, index) => (
                <button
                  key={page.id}
                  type="button"
                  onClick={() => setActivePage(page.id)}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg text-left text-xs font-semibold cursor-pointer ${
                    effectivePage === page.id ? 'bg-[#19191a] text-white' : 'text-stone-700 hover:bg-amber-50'
                  }`}
                >
                  <span className="truncate">
                    <span className="text-[#dfa974] font-mono mr-1.5">{index + 1}.</span>
                    {page.title}
                  </span>
                  {page.badge ? <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-stone-100 text-stone-700">{page.badge}</span> : null}
                </button>
              ))}
            </nav>
          )}
        </aside>

        <main className="flex-1 min-w-0 w-full space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white border rounded-xl p-5">
            <div>
              <p className="text-xs uppercase tracking-[0.2em] text-[#dfa974] font-bold">
                {activeStaff.fullName} ({activeStaff.role}) &bull; {activeTenantOverride} &bull; {currentPageMeta.title}
              </p>
              <h1 className="font-serif text-2xl sm:text-3xl font-bold mt-1">{currentPageMeta.title}</h1>
              <p className="text-xs text-stone-500 mt-1">{currentPageMeta.subtitle}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {isSuperAdmin && subscriptions.length > 0 && (
                <select
                  value={activeTenantOverride}
                  onChange={(e) => handleSwitchTenantContext(e.target.value)}
                  aria-label="Active tenant context"
                  className="border border-stone-300 bg-stone-50 px-2.5 py-2 rounded text-xs font-mono"
                >
                  {subscriptions.map((sub) => (
                    <option key={sub.tenantId} value={sub.tenantId}>
                      {sub.tenantId} ({sub.status})
                    </option>
                  ))}
                  {!subscriptions.some((s) => s.tenantId === DEFAULT_TENANT_ID) && (
                    <option value={DEFAULT_TENANT_ID}>{DEFAULT_TENANT_ID}</option>
                  )}
                </select>
              )}
              <Link href="/pms/finance" className="border px-3.5 py-2 rounded text-xs font-semibold whitespace-nowrap">Finance Page</Link>
              <button
                type="button"
                onClick={openMyProfileModal}
                className="border border-stone-300 bg-white hover:border-[#dfa974] px-3.5 py-2 rounded text-xs font-semibold whitespace-nowrap cursor-pointer"
              >
                My Profile
              </button>
              <button type="button" onClick={() => void handleStaffLogout()} className="border border-rose-300 bg-rose-50 text-rose-700 px-3.5 py-2 rounded text-xs font-semibold whitespace-nowrap cursor-pointer">
                Sign Out
              </button>
              <button type="button" onClick={refreshActiveTabData} className="bg-[#dfa974] text-white px-4 py-2 rounded text-xs font-semibold uppercase whitespace-nowrap cursor-pointer">
                Refresh
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="bg-white border rounded-xl p-4">
              <p className="text-xs uppercase text-stone-500">Matching Reservations</p>
              <p className="text-2xl font-bold mt-1">{filteredBookings.length}</p>
              <p className="text-xs text-stone-500 mt-1">{totalNights} booked night(s)</p>
            </div>
            <div className="bg-white border rounded-xl p-4">
              <p className="text-xs uppercase text-stone-500">Confirmed Revenue ({currency})</p>
              <p className="text-2xl font-bold text-[#dfa974] mt-1">{formatMoneyFromNGN(totalRevenueNGN, currency)}</p>
            </div>
            <div className="bg-white border rounded-xl p-4">
              <p className="text-xs uppercase text-stone-500">Purchase Expenses ({currency})</p>
              <p className="text-2xl font-bold text-rose-700 mt-1">{formatMoneyFromNGN(totalExpensePaidNGN, currency)}</p>
            </div>
            <div className="bg-white border rounded-xl p-4">
              <p className="text-xs uppercase text-stone-500">Net Operating ({currency})</p>
              <p className="text-2xl font-bold text-emerald-700 mt-1">{formatMoneyFromNGN(netOperatingNGN, currency)}</p>
            </div>
          </div>

          <div className="bg-white border rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <input type="text" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} placeholder="Search ref, guest, email, room code..." className="border rounded px-3 py-1.5 text-sm flex-1 min-w-[200px]" />
            <div className="flex flex-wrap gap-1.5">
              {(hasAllLocationAccess ? locationFilters : allowedBranchLocations).map((loc) => (
                <button
                  key={loc}
                  type="button"
                  onClick={() => setLocationFilter(loc as 'All' | LocationName)}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold cursor-pointer ${
                    effectiveLocationFilter === loc ? 'bg-[#19191a] text-white' : 'bg-stone-100 text-stone-700'
                  }`}
                >
                  {loc}
                </button>
              ))}
            </div>
          </div>

          {effectivePage === 'tenants' && isSuperAdmin && (
            <section className="space-y-6">
              {subError ? (
                <p className="text-xs font-semibold text-rose-800 bg-rose-50 border border-rose-200 rounded-lg px-4 py-2.5">
                  {subError}
                </p>
              ) : null}
              {subNotice ? (
                <p className="text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-2.5">
                  {subNotice}
                </p>
              ) : null}

              <form onSubmit={handleCreateSubscription} className="bg-white border rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-serif text-lg font-bold">Register New Hotel / Vacation Home Subscription</h2>
                    <p className="text-xs text-stone-500">
                      Provision plan quotas, status, custom domain, feature flags, and initial owner account without code changes.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleExportSubscriptionsCsv}
                    className="border rounded px-3 py-1.5 text-xs font-semibold hover:bg-stone-50 cursor-pointer"
                  >
                    Export CSV
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <input
                    type="text"
                    value={subPropertyName}
                    onChange={(e) => setSubPropertyName(e.target.value)}
                    placeholder="Property / Hotel Name"
                    required
                    className="border rounded px-3 py-2 text-sm"
                  />
                  <input
                    type="text"
                    value={subTenantId}
                    onChange={(e) => setSubTenantId(e.target.value)}
                    placeholder="Tenant ID (e.g. ten_lagos_royal)"
                    className="border rounded px-3 py-2 text-sm font-mono"
                  />
                  <input
                    type="text"
                    value={subCustomDomain}
                    onChange={(e) => setSubCustomDomain(e.target.value)}
                    placeholder="Custom Domain (optional)"
                    className="border rounded px-3 py-2 text-sm"
                  />
                  <input
                    type="email"
                    value={subContactEmail}
                    onChange={(e) => setSubContactEmail(e.target.value)}
                    placeholder="Owner / Billing Email"
                    required
                    className="border rounded px-3 py-2 text-sm"
                  />

                  <select
                    value={subPlan}
                    onChange={(e) => handlePlanPresetChange(e.target.value as SubscriptionPlan)}
                    className="border rounded px-3 py-2 text-sm"
                  >
                    <option value="STARTER">STARTER (₦45,000/mo)</option>
                    <option value="GROWTH">GROWTH (₦120,000/mo)</option>
                    <option value="ENTERPRISE">ENTERPRISE (₦320,000/mo)</option>
                  </select>
                  <select
                    value={subStatus}
                    onChange={(e) => setSubStatus(e.target.value as SubscriptionStatus)}
                    className="border rounded px-3 py-2 text-sm"
                  >
                    <option value="ACTIVE">ACTIVE</option>
                    <option value="TRIAL">TRIAL</option>
                    <option value="SUSPENDED">SUSPENDED</option>
                  </select>
                  <select
                    value={subCurrency}
                    onChange={(e) => setSubCurrency(e.target.value as CurrencyCode)}
                    className="border rounded px-3 py-2 text-sm"
                  >
                    <option value="NGN">NGN</option>
                    <option value="USD">USD</option>
                    <option value="EUR">EUR</option>
                    <option value="GBP">GBP</option>
                  </select>
                  <input
                    type="number"
                    min={7}
                    value={subBillingDays}
                    onChange={(e) => setSubBillingDays(e.target.value)}
                    placeholder="Billing days"
                    className="border rounded px-3 py-2 text-sm"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <input
                    type="text"
                    value={subBranchesText}
                    onChange={(e) => setSubBranchesText(e.target.value)}
                    placeholder="Branches (comma-separated)"
                    className="border rounded px-3 py-2 text-sm"
                  />
                  <label className="text-xs text-stone-600 flex items-center justify-between border rounded px-3 py-2">
                    <span>Max Rooms</span>
                    <input type="number" min={1} value={subMaxRooms} onChange={(e) => setSubMaxRooms(e.target.value)} className="w-20 text-right font-semibold" />
                  </label>
                  <label className="text-xs text-stone-600 flex items-center justify-between border rounded px-3 py-2">
                    <span>Max Staff</span>
                    <input type="number" min={1} value={subMaxStaff} onChange={(e) => setSubMaxStaff(e.target.value)} className="w-20 text-right font-semibold" />
                  </label>
                  <label className="text-xs text-stone-600 flex items-center justify-between border rounded px-3 py-2">
                    <span>Max Branches</span>
                    <input type="number" min={1} value={subMaxBranches} onChange={(e) => setSubMaxBranches(e.target.value)} className="w-20 text-right font-semibold" />
                  </label>
                </div>

                <div className="flex flex-wrap gap-4 text-xs font-medium text-stone-700">
                  {(
                    [
                      ['otaSync', 'OTA Channel Sync'],
                      ['menuChart', 'Menu Chart'],
                      ['purchaseLedger', 'Purchase Ledger'],
                      ['auditExport', 'Audit Export'],
                    ] as Array<[keyof SubscriptionFeatureFlags, string]>
                  ).map(([key, label]) => (
                    <label key={key} className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={subFeatures[key]}
                        onChange={(e) =>
                          setSubFeatures((prev) => ({ ...prev, [key]: e.target.checked }))
                        }
                      />
                      {label}
                    </label>
                  ))}
                </div>

                <div className="border-t pt-3 grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <input
                    type="text"
                    value={subOwnerName}
                    onChange={(e) => setSubOwnerName(e.target.value)}
                    placeholder="Initial Admin Name (optional)"
                    className="border rounded px-3 py-2 text-sm"
                  />
                  <input
                    type="email"
                    value={subOwnerEmail}
                    onChange={(e) => setSubOwnerEmail(e.target.value)}
                    placeholder="Initial Admin Email (optional)"
                    className="border rounded px-3 py-2 text-sm"
                  />
                  <input
                    type="password"
                    value={subOwnerPassword}
                    onChange={(e) => setSubOwnerPassword(e.target.value)}
                    placeholder="Initial Admin Password (8+ chars)"
                    className="border rounded px-3 py-2 text-sm"
                  />
                </div>

                <button
                  type="submit"
                  disabled={subSubmitting}
                  className="bg-[#19191a] text-white text-xs font-semibold uppercase px-5 py-2.5 rounded cursor-pointer disabled:opacity-50"
                >
                  {subSubmitting ? 'Provisioning...' : 'Register Subscription'}
                </button>
              </form>

              <div className="bg-white border rounded-xl p-4 flex flex-wrap gap-2 items-center justify-between">
                <input
                  type="text"
                  value={subSearch}
                  onChange={(e) => setSubSearch(e.target.value)}
                  placeholder="Filter subscriptions by tenant, name, domain, email..."
                  className="border rounded px-3 py-1.5 text-sm flex-1 min-w-[220px]"
                />
                <div className="flex flex-wrap gap-1.5">
                  {(['ALL', 'STARTER', 'GROWTH', 'ENTERPRISE'] as const).map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setSubPlanFilter(p)}
                      className={`px-3 py-1 rounded text-xs font-semibold cursor-pointer ${
                        subPlanFilter === p ? 'bg-[#19191a] text-white' : 'bg-stone-100'
                      }`}
                    >
                      {p}
                    </button>
                  ))}
                  {(['ALL', 'ACTIVE', 'TRIAL', 'SUSPENDED'] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setSubStatusFilter(st)}
                      className={`px-3 py-1 rounded text-xs font-semibold cursor-pointer ${
                        subStatusFilter === st ? 'bg-[#dfa974] text-white' : 'bg-stone-100'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>

              <div className="bg-white border rounded-xl overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-stone-100 text-xs uppercase">
                    <tr>
                      <th className="py-3 px-4">Tenant / Property</th>
                      <th className="py-3 px-4">Plan &amp; Quotas</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4">Renewal</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {subLoading ? (
                      <tr>
                        <td colSpan={5} className="py-4 px-4 text-xs text-stone-500">
                          Loading subscriptions...
                        </td>
                      </tr>
                    ) : filteredSubscriptions.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-4 px-4 text-xs text-stone-500">
                          No matching property subscriptions.
                        </td>
                      </tr>
                    ) : (
                      filteredSubscriptions.map((sub) => {
                        const busy = subBusyId === sub.tenantId;
                        return (
                          <tr key={sub.tenantId}>
                            <td className="py-3 px-4">
                              <p className="font-semibold">{sub.propertyName}</p>
                              <p className="font-mono text-xs text-stone-500">{sub.tenantId}</p>
                              {sub.customDomain && (
                                <p className="text-xs text-amber-700">{sub.customDomain}</p>
                              )}
                            </td>
                            <td className="py-3 px-4 text-xs">
                              <p className="font-bold">{sub.plan} · {sub.primaryCurrency}</p>
                              <p className="text-stone-500">
                                Rooms: {sub.maxRooms} · Staff: {sub.maxStaff} · Branches: {sub.maxBranches}
                              </p>
                            </td>
                            <td className="py-3 px-4">
                              <span
                                className={`text-[11px] font-bold px-2 py-0.5 rounded ${
                                  sub.status === 'ACTIVE'
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : sub.status === 'TRIAL'
                                    ? 'bg-amber-100 text-amber-800'
                                    : 'bg-rose-100 text-rose-800'
                                }`}
                              >
                                {sub.status}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-xs">{formatDateShort(sub.billingCycleEnd)}</td>
                            <td className="py-3 px-4 text-right space-x-1.5 whitespace-nowrap">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleToggleSubscriptionStatus(sub)}
                                className="border rounded px-2.5 py-1 text-xs font-semibold hover:bg-stone-50 cursor-pointer disabled:opacity-50"
                              >
                                {sub.status === 'ACTIVE' ? 'Suspend' : 'Activate'}
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleExtendSubscriptionBilling(sub, 30)}
                                className="border rounded px-2.5 py-1 text-xs font-semibold hover:bg-stone-50 cursor-pointer disabled:opacity-50"
                              >
                                +30d
                              </button>
                              <button
                                type="button"
                                onClick={() => handleSwitchTenantContext(sub.tenantId)}
                                className="bg-[#19191a] text-white rounded px-2.5 py-1 text-xs font-semibold cursor-pointer"
                              >
                                Scope
                              </button>
                              <button
                                type="button"
                                onClick={() => setSelectedSubInvite(sub)}
                                className="border border-[#dfa974] text-[#9a6735] rounded px-2.5 py-1 text-xs font-semibold cursor-pointer"
                              >
                                Onboarding
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {selectedSubInvite && (
                <div className="bg-white border-2 border-[#dfa974] rounded-xl p-5 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <h3 className="font-serif text-base font-bold">
                      Tenant Onboarding Kit — {selectedSubInvite.propertyName}
                    </h3>
                    <button
                      type="button"
                      onClick={() => setSelectedSubInvite(null)}
                      className="text-stone-500 hover:text-stone-900 cursor-pointer"
                    >
                      Close
                    </button>
                  </div>
                  <p className="font-mono bg-stone-50 border rounded p-3">
                    Tenant ID: {selectedSubInvite.tenantId} | Plan: {selectedSubInvite.plan} | Login Header: x-tenant-id: {selectedSubInvite.tenantId}
                  </p>
                </div>
              )}
            </section>
          )}

          {effectivePage === 'restrictions' && (
            <form onSubmit={handleEvaluateRestrictions} className="bg-white border rounded-xl p-6 space-y-4 max-w-2xl">
              <div className="grid grid-cols-2 gap-3">
                <input type="date" value={restrictionCheckIn} onChange={(e) => setRestrictionCheckIn(e.target.value)} className="border rounded px-3 py-2 text-sm" />
                <input type="date" value={restrictionCheckOut} onChange={(e) => setRestrictionCheckOut(e.target.value)} className="border rounded px-3 py-2 text-sm" />
              </div>
              <div className="flex flex-wrap gap-4 text-sm">
                <label className="flex items-center gap-2">Min Nights <input type="number" min={1} value={restrictionMinNights} onChange={(e) => setRestrictionMinNights(e.target.value)} className="border rounded px-2 py-1 w-20" /></label>
                <label className="flex items-center gap-2"><input type="checkbox" checked={restrictionCta} onChange={(e) => setRestrictionCta(e.target.checked)} /> CTA</label>
                <label className="flex items-center gap-2"><input type="checkbox" checked={restrictionCtd} onChange={(e) => setRestrictionCtd(e.target.checked)} /> CTD</label>
              </div>
              <button type="submit" className="bg-[#19191a] text-white text-xs font-semibold uppercase px-5 py-2.5 rounded cursor-pointer">Evaluate Stay Rules</button>
              {restrictionResult ? <pre className="bg-stone-950 text-emerald-300 text-xs p-4 rounded overflow-x-auto">{restrictionResult}</pre> : null}
            </form>
          )}

          {effectivePage === 'channels' && (
            <div className="bg-white border rounded-xl p-6 space-y-4 max-w-2xl">
              <div className="flex flex-wrap gap-3 items-center">
                <select value={channelProvider} onChange={(e) => setChannelProvider(e.target.value as 'Airbnb' | 'Booking.com' | 'iCal')} className="border rounded px-3 py-2 text-sm">
                  <option value="Airbnb">Airbnb</option>
                  <option value="Booking.com">Booking.com</option>
                  <option value="iCal">iCal</option>
                </select>
                <input type="password" value={workerSecretInput} onChange={(e) => setWorkerSecretInput(e.target.value)} placeholder="Worker secret" className="border rounded px-3 py-2 text-sm" />
                <button type="button" onClick={() => void handleRunChannelSync()} className="bg-[#dfa974] text-white text-xs font-semibold uppercase px-5 py-2.5 rounded cursor-pointer">Sync Channel</button>
              </div>
              {channelSyncNotice ? <p className="text-xs font-mono bg-stone-50 border rounded p-3">{channelSyncNotice}</p> : null}
            </div>
          )}

          {effectivePage === 'housekeeping' && (
            <div className="space-y-3">
              {housekeepingNotice ? <p className="text-xs font-semibold text-emerald-700">{housekeepingNotice}</p> : null}
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {filteredUnits.map((unit) => {
                  const status = housekeepingMap[unit.id] ?? 'CLEAN';
                  return (
                    <div key={unit.id} className="bg-white border rounded-xl p-4 space-y-2.5">
                      <div className="flex justify-between items-start">
                        <div>
                          <p className="text-xs font-mono text-stone-500">{unit.unitCode}</p>
                          <p className="font-semibold">{unit.name}</p>
                        </div>
                        <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-stone-100">{status}</span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {(['CLEAN', 'DIRTY', 'INSPECTING', 'OUT_OF_SERVICE'] as HousekeepingStatus[]).map((st) => (
                          <button key={st} type="button" onClick={() => { setHousekeepingMap((p) => ({ ...p, [unit.id]: st })); setHousekeepingNotice(`Updated ${unit.unitCode} to ${st}.`); }} className="text-[11px] border rounded px-2 py-1 cursor-pointer">
                            {st}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {effectivePage === 'finance' && (
            <div className="space-y-5">
              <div className="flex flex-wrap gap-2 items-center">
                <input type="password" value={workerSecretInput} onChange={(e) => setWorkerSecretInput(e.target.value)} placeholder="Worker secret" className="border rounded px-3 py-2 text-sm bg-white" />
                <button type="button" onClick={() => void loadLedgerSummary()} className="border rounded px-3 py-2 text-xs font-semibold bg-white cursor-pointer">Load Ledger Summary</button>
              </div>
              {ledgerSummary ? (
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="bg-white border rounded-xl p-4"><p className="text-xs text-stone-500">Snapshot Total</p><p className="text-xl font-bold mt-1">{formatMinorNGN(ledgerSummary.totals.snapshotTotalMinor)}</p></div>
                  <div className="bg-white border rounded-xl p-4"><p className="text-xs text-stone-500">Net Folio</p><p className="text-xl font-bold mt-1">{formatMinorNGN(ledgerSummary.totals.netFolioMinor)}</p></div>
                  <div className="bg-white border rounded-xl p-4"><p className="text-xs text-stone-500">Drifted Rows</p><p className="text-xl font-bold mt-1">{ledgerSummary.totals.driftedCount}</p></div>
                  <div className="bg-white border rounded-xl p-4"><p className="text-xs text-stone-500">Active Holds</p><p className="text-xl font-bold mt-1">{ledgerSummary.inventory.activeHolds}</p></div>
                </div>
              ) : null}
              <form onSubmit={handleIssueRefund} className="bg-white border rounded-xl p-5 space-y-3 max-w-xl">
                <h2 className="font-serif text-lg font-bold">Record Folio Refund</h2>
                <div className="grid grid-cols-2 gap-3">
                  <input type="text" value={refundBookingRef} onChange={(e) => setRefundBookingRef(e.target.value)} placeholder="Booking ref" required className="border rounded px-3 py-2 text-sm" />
                  <input type="number" value={refundAmountNGN} onChange={(e) => setRefundAmountNGN(e.target.value)} placeholder="Amount NGN" required className="border rounded px-3 py-2 text-sm" />
                </div>
                <input type="text" value={refundReason} onChange={(e) => setRefundReason(e.target.value)} placeholder="Reason" className="w-full border rounded px-3 py-2 text-sm" />
                <button type="submit" className="bg-[#19191a] text-white text-xs font-semibold uppercase px-5 py-2.5 rounded cursor-pointer">Issue Refund</button>
              </form>
              {workerNotice ? <pre className="bg-stone-950 text-emerald-300 text-xs p-4 rounded overflow-x-auto">{workerNotice}</pre> : null}
            </div>
          )}

          {effectivePage === 'outbox' && (
            <div className="bg-white border rounded-xl p-6 space-y-4 max-w-2xl">
              <div className="flex flex-wrap gap-3 items-center">
                <input type="password" value={workerSecretInput} onChange={(e) => setWorkerSecretInput(e.target.value)} placeholder="OUTBOX_WORKER_SECRET" className="border rounded px-3 py-2 text-sm" />
                <button type="button" onClick={() => void handleRunWorkerEndpoint('/api/pms/reconcile')} className="bg-[#19191a] text-white text-xs font-semibold uppercase px-4 py-2.5 rounded cursor-pointer">Reconcile Holds</button>
                <button type="button" onClick={() => void handleRunWorkerEndpoint('/api/pms/outbox/dispatch')} className="bg-[#dfa974] text-white text-xs font-semibold uppercase px-4 py-2.5 rounded cursor-pointer">Dispatch Outbox</button>
              </div>
              {workerNotice ? <pre className="bg-stone-950 text-emerald-300 text-xs p-4 rounded overflow-x-auto">{workerNotice}</pre> : null}
            </div>
          )}

          {effectivePage === 'rooms' && (
            <section className="space-y-4">
              {activeSubscriptionPlan && (
                <div className="bg-white border rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span>
                    Plan quota: <strong>{units.length} / {activeSubscriptionPlan.maxRooms}</strong> rooms on{' '}
                    <strong>{activeSubscriptionPlan.plan}</strong>
                  </span>
                  {roomQuotaReached && (
                    <span className="font-semibold text-amber-800">Quota reached — upgrade plan to add new units</span>
                  )}
                </div>
              )}
              <form
                ref={roomFormRef}
                onSubmit={handleAddOrUpdateRoom}
                className={`bg-white border rounded-xl p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3 items-end ${
                  editingUnitId ? 'border-[#dfa974] ring-1 ring-[#dfa974]' : ''
                }`}
              >
                <select value={newLocation} disabled={!hasAllLocationAccess} onChange={(e) => { const loc = e.target.value as LocationName; setNewLocation(loc); setNewApartmentName(`Abmato ${loc}`); }} className="border rounded px-2.5 py-2 text-sm">
                  {allowedBranchLocations.map((loc) => <option key={loc} value={loc}>{loc}</option>)}
                </select>
                <input type="text" value={newUnitCode} onChange={(e) => setNewUnitCode(e.target.value)} placeholder="Unit code" required className="border rounded px-2.5 py-2 text-sm" />
                <input type="text" value={newRoomName} onChange={(e) => setNewRoomName(e.target.value)} placeholder="Room name" required className="border rounded px-2.5 py-2 text-sm" />
                <select value={newCategory} onChange={(e) => setNewCategory(e.target.value as PropertyCategory)} className="border rounded px-2.5 py-2 text-sm">
                  <option value="Hotel Suite">Hotel Suite</option>
                  <option value="Vacation Villa">Vacation Villa</option>
                  <option value="Penthouse Apartment">Penthouse Apartment</option>
                  <option value="Beachfront Residence">Beachfront Residence</option>
                </select>
                <input type="number" value={newNightlyRateNGN} onChange={(e) => setNewNightlyRateNGN(e.target.value)} className="border rounded px-2.5 py-2 text-sm" />
                <button type="submit" className="bg-[#dfa974] text-white text-xs font-semibold uppercase px-4 py-2.5 rounded cursor-pointer">
                  {editingUnitId ? 'Update Room' : 'Save Room'}
                </button>
                {editingUnitId ? (
                  <button type="button" onClick={resetRoomForm} className="border text-xs font-semibold px-3 py-2.5 rounded cursor-pointer">
                    Cancel
                  </button>
                ) : (
                  <button type="button" onClick={resetRoomForm} className="border text-xs font-semibold px-3 py-2.5 rounded cursor-pointer">
                    New
                  </button>
                )}
              </form>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-stone-500">
                <span>Double-click any room row below to load it into the top editor.</span>
                {unitStatusMsg ? <span className="font-semibold text-emerald-700">{unitStatusMsg}</span> : null}
              </div>
              <div className="bg-white border rounded-xl overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-stone-100 text-xs uppercase">
                    <tr>
                      <th className="py-3 px-4">Location</th>
                      <th className="py-3 px-4">Code</th>
                      <th className="py-3 px-4">Room</th>
                      <th className="py-3 px-4">Effective Rate</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {filteredUnits.map((u) => {
                      const eff = getEffectiveNightlyRateNGN(u, calendarPreviewDate);
                      const isEditingRow = editingUnitId === u.id;
                      return (
                        <tr
                          key={u.id}
                          onDoubleClick={() => openEditRoom(u)}
                          title="Double-click to edit in top bar"
                          className={`cursor-pointer select-none transition ${
                            isEditingRow ? 'bg-amber-50' : 'hover:bg-stone-50'
                          }`}
                        >
                          <td className="py-2.5 px-4 font-semibold">{u.location}</td>
                          <td className="py-2.5 px-4 font-mono text-xs">{u.unitCode}</td>
                          <td className="py-2.5 px-4">{u.name}</td>
                          <td className="py-2.5 px-4 font-bold text-[#dfa974]">{formatMoneyFromNGN(eff.rateNGN, currency)}</td>
                          <td className="py-2.5 px-4 text-right space-x-2" onDoubleClick={(e) => e.stopPropagation()}>
                            <button type="button" onClick={() => openEditRoom(u)} className="text-xs border rounded px-2.5 py-1 cursor-pointer">Edit</button>
                            <button type="button" disabled={unitBusyId === u.id} onClick={() => void handleDeleteRoom(u)} className="text-xs border border-rose-300 bg-rose-50 text-rose-700 rounded px-2.5 py-1 cursor-pointer disabled:opacity-50">
                              {unitBusyId === u.id ? 'Deleting...' : 'Delete'}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <form onSubmit={handleSaveRateSchedule} className="bg-white border rounded-xl p-4 flex flex-wrap gap-3 items-end">
                <select value={effectiveScheduleUnitId} onChange={(e) => setScheduleUnitId(e.target.value)} className="border rounded px-2.5 py-2 text-sm">
                  {filteredUnits.map((u) => <option key={u.id} value={u.id}>{u.unitCode} — {u.name}</option>)}
                </select>
                <input type="date" value={scheduleStartDate} onChange={(e) => setScheduleStartDate(e.target.value)} className="border rounded px-2.5 py-2 text-sm" />
                <input type="date" value={scheduleEndDate} onChange={(e) => setScheduleEndDate(e.target.value)} className="border rounded px-2.5 py-2 text-sm" />
                <input type="number" value={scheduleRateNGN} onChange={(e) => setScheduleRateNGN(e.target.value)} className="border rounded px-2.5 py-2 text-sm w-32" />
                <input type="text" value={scheduleLabel} onChange={(e) => setScheduleLabel(e.target.value)} className="border rounded px-2.5 py-2 text-sm" />
                <button type="submit" className="bg-[#19191a] text-white text-xs font-semibold uppercase px-4 py-2.5 rounded cursor-pointer">Add Rate Rule</button>
              </form>
              {scheduleNotice ? <p className="text-xs font-semibold text-amber-800">{scheduleNotice}</p> : null}
            </section>
          )}

          {effectivePage === 'fx' && (
            <form onSubmit={handleSaveFxRates} className="bg-white border rounded-xl p-6 space-y-4 max-w-lg">
              <div className="grid grid-cols-3 gap-3">
                <input type="number" value={ngnPerUsd} onChange={(e) => setNgnPerUsd(e.target.value)} className="border rounded px-3 py-2 text-sm" />
                <input type="number" value={ngnPerEur} onChange={(e) => setNgnPerEur(e.target.value)} className="border rounded px-3 py-2 text-sm" />
                <input type="number" value={ngnPerGbp} onChange={(e) => setNgnPerGbp(e.target.value)} className="border rounded px-3 py-2 text-sm" />
              </div>
              {fxMessage ? <p className="text-xs font-semibold text-emerald-700">{fxMessage}</p> : null}
              <button type="submit" className="bg-[#19191a] text-white text-xs font-semibold uppercase px-5 py-2.5 rounded cursor-pointer">Save FX</button>
            </form>
          )}

          {effectivePage === 'bookings' && (
            <div className="space-y-4">
              <div className="flex flex-wrap gap-2">
                {BOOKING_STATUS_FILTERS.map((st) => (
                  <button key={st} type="button" onClick={() => setBookingStatusFilter(st)} className={`px-3 py-1 rounded text-xs font-semibold cursor-pointer ${bookingStatusFilter === st ? 'bg-[#19191a] text-white' : 'bg-white border'}`}>
                    {st}
                  </button>
                ))}
                {GATEWAY_FILTERS.map((gw) => (
                  <button key={gw} type="button" onClick={() => setGatewayFilter(gw)} className={`px-3 py-1 rounded text-xs font-semibold cursor-pointer ${gatewayFilter === gw ? 'bg-[#dfa974] text-white' : 'bg-white border'}`}>
                    {gw}
                  </button>
                ))}
              </div>
              {bookingActionError ? <p className="text-xs font-semibold text-rose-800 bg-rose-50 border border-rose-200 p-2.5 rounded">{bookingActionError}</p> : null}
              {bookingActionMsg ? <p className="text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 p-2.5 rounded">{bookingActionMsg}</p> : null}
              {errorMsg ? <p className="text-xs text-red-700">{errorMsg}</p> : null}

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                <div className="lg:col-span-8 bg-white border rounded-xl overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-stone-100 text-xs uppercase">
                      <tr>
                        <th className="py-3 px-4">Ref</th>
                        <th className="py-3 px-4">Guest</th>
                        <th className="py-3 px-4">Room</th>
                        <th className="py-3 px-4">Status</th>
                        <th className="py-3 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {filteredBookings.map((b) => {
                        const isPicked = activeLedgerBooking?.bookingReference === b.bookingReference;
                        const isBusy = bookingBusyRef === b.bookingReference;
                        const isCheckedIn = b.status === 'CHECKED_IN';
                        const isFinal = b.status === 'COMPLETED' || b.status === 'CANCELLED';
                        return (
                          <tr
                            key={b.bookingReference}
                            onClick={() => void handlePickLedgerBooking(b)}
                            className={`cursor-pointer transition ${
                              isPicked ? 'bg-amber-50' : 'hover:bg-stone-50'
                            }`}
                          >
                            <td className="py-3 px-4 font-mono text-xs font-bold">{b.bookingReference}</td>
                            <td className="py-3 px-4">{b.guest.fullName}</td>
                            <td className="py-3 px-4">{b.unit.name} ({b.unit.unitCode} · {b.unit.location})</td>
                            <td className="py-3 px-4 text-xs font-bold">{b.status}</td>
                            <td
                              className="py-3 px-4 text-right space-x-2"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button type="button" onClick={() => setSelectedBooking(b)} className="text-xs font-semibold text-[#dfa974] cursor-pointer">Folio</button>
                              <button
                                type="button"
                                disabled={isBusy || isCheckedIn || isFinal}
                                onClick={() => void handleReservationLifecycleAction(b.bookingReference, 'CHECKED_IN')}
                                className="text-xs font-semibold text-sky-700 disabled:text-stone-400 cursor-pointer disabled:cursor-not-allowed"
                              >
                                {isCheckedIn ? 'Checked In' : 'Check In'}
                              </button>
                              <button
                                type="button"
                                disabled={isBusy || b.status === 'COMPLETED'}
                                onClick={() => void handleReservationLifecycleAction(b.bookingReference, 'COMPLETED')}
                                className="text-xs font-semibold text-emerald-700 disabled:text-stone-400 cursor-pointer disabled:cursor-not-allowed"
                              >
                                Check Out
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="lg:col-span-4 bg-white border rounded-xl p-5 space-y-3">
                  <p className="text-xs uppercase tracking-[0.15em] text-[#dfa974] font-bold">
                    Auto-Loaded Confirmation
                  </p>
                  {activeLedgerBooking ? (
                    <dl className="space-y-2 text-sm">
                      <div>
                        <dt className="text-xs text-stone-500">Booking Reference</dt>
                        <dd className="font-mono text-xs font-bold">{activeLedgerBooking.bookingReference}</dd>
                      </div>
                      <div>
                        <dt className="text-xs text-stone-500">Payment Reference</dt>
                        <dd className="font-mono text-xs break-all">{activeLedgerBooking.paymentReference}</dd>
                      </div>
                      <div>
                        <dt className="text-xs text-stone-500">Picked Room</dt>
                        <dd className="font-semibold">
                          {activeLedgerBooking.unit.name} ({activeLedgerBooking.unit.unitCode})
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-stone-500">Guest / Payer</dt>
                        <dd>
                          {activeLedgerBooking.guest.fullName} ({activeLedgerBooking.guest.email})
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-stone-500">Amount &amp; Status</dt>
                        <dd className="font-bold">
                          {formatMoneyFromNGN(activeLedgerBooking.quote.totalAmountNGN, currency)} &bull;{' '}
                          {activeLedgerBooking.status}
                        </dd>
                      </div>
                    </dl>
                  ) : (
                    <p className="text-xs text-stone-500">Click any reservation row to load confirmation details.</p>
                  )}
                </div>
              </div>
            </div>
          )}

          {effectivePage === 'payment-log' && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">
                {PAYMENT_SOURCE_FILTERS.map((s) => (
                  <button key={s} type="button" onClick={() => setPaymentSourceFilter(s)} className={`px-3 py-1 rounded text-xs font-semibold cursor-pointer ${paymentSourceFilter === s ? 'bg-[#19191a] text-white' : 'bg-white border'}`}>{s}</button>
                ))}
                {PAYMENT_STATUS_FILTERS.map((st) => (
                  <button key={st} type="button" onClick={() => setPaymentStatusFilter(st)} className={`px-3 py-1 rounded text-xs font-semibold cursor-pointer ${paymentStatusFilter === st ? 'bg-[#dfa974] text-white' : 'bg-white border'}`}>{st}</button>
                ))}
              </div>
              <div className="bg-white border rounded-xl overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-stone-100 text-xs uppercase">
                    <tr>
                      <th className="py-3 px-4">Ref</th>
                      <th className="py-3 px-4">Payer</th>
                      <th className="py-3 px-4">Location / Booking</th>
                      <th className="py-3 px-4">Source</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {filteredPaymentLogs.map((p) => (
                      <tr key={p.id}>
                        <td className="py-3 px-4 font-mono text-xs break-all">{p.paymentReference}</td>
                        <td className="py-3 px-4 text-xs">
                          <p className="font-semibold">{p.guestName || 'Guest'}</p>
                          <p className="text-stone-500">{p.guestEmail || '—'}</p>
                        </td>
                        <td className="py-3 px-4 text-xs">
                          <p>{p.location || '—'}</p>
                          <p className="font-mono text-stone-500">{p.bookingReference || '—'}</p>
                        </td>
                        <td className="py-3 px-4 text-xs">{p.source}</td>
                        <td className="py-3 px-4 text-xs font-bold">{p.status}</td>
                        <td className="py-3 px-4 text-right font-bold">{formatMoneyFromNGN(p.amountNGN, currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {effectivePage === 'service' && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2 items-center justify-between">
                <div className="flex gap-2">
                  {DEPARTMENT_FILTERS.map((d) => (
                    <button key={d} type="button" onClick={() => setDepartmentFilter(d)} className={`px-3 py-1 rounded text-xs font-semibold cursor-pointer ${departmentFilter === d ? 'bg-[#19191a] text-white' : 'bg-white border'}`}>{d}</button>
                  ))}
                </div>
                <select value={trafficMode} onChange={(e) => setTrafficMode(e.target.value as 'NORMAL' | 'HIGH_VOLUME' | 'HOLD')} className="border rounded px-3 py-1.5 text-xs bg-white">
                  <option value="NORMAL">NORMAL</option>
                  <option value="HIGH_VOLUME">HIGH_VOLUME</option>
                  <option value="HOLD">HOLD</option>
                </select>
              </div>
              {serviceStatusMsg ? <p className="text-xs font-semibold text-emerald-700">{serviceStatusMsg}</p> : null}
              <div className="bg-white border rounded-xl overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-stone-100 text-xs uppercase">
                    <tr><th className="py-3 px-4">Ticket</th><th className="py-3 px-4">Dept</th><th className="py-3 px-4">Guest</th><th className="py-3 px-4">Status</th><th className="py-3 px-4 text-right">Dispatch</th></tr>
                  </thead>
                  <tbody className="divide-y">
                    {filteredServiceRequests.map((r) => (
                      <tr key={r.requestId}>
                        <td className="py-3 px-4 font-mono text-xs">{r.requestId}</td>
                        <td className="py-3 px-4">{r.department}</td>
                        <td className="py-3 px-4">{r.guestName}</td>
                        <td className="py-3 px-4 text-xs font-bold">{r.status}</td>
                        <td className="py-3 px-4 text-right space-x-2">
                          <button type="button" onClick={() => void handleServiceStatusChange(r.requestId, 'PREPARING')} className="text-xs text-amber-700 cursor-pointer">Prepare</button>
                          <button type="button" onClick={() => void handleServiceStatusChange(r.requestId, 'DELIVERED')} className="text-xs text-emerald-700 cursor-pointer">Deliver</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {effectivePage === 'menu-chart' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <form onSubmit={handleSaveMenuItem} className="lg:col-span-5 bg-white border rounded-xl p-5 space-y-3">
                <input type="text" value={menuName} onChange={(e) => setMenuName(e.target.value)} placeholder="Menu name" required className="w-full border rounded px-3 py-2 text-sm" />
                <div className="grid grid-cols-2 gap-3">
                  <select value={menuDepartment} onChange={(e) => setMenuDepartment(e.target.value as ServiceDepartment)} className="border rounded px-3 py-2 text-sm">
                    <option value="Kitchen">Kitchen</option>
                    <option value="Bar">Bar</option>
                    <option value="Room Service">Room Service</option>
                  </select>
                  <input type="number" value={menuPriceNGN} onChange={(e) => setMenuPriceNGN(e.target.value)} className="border rounded px-3 py-2 text-sm" />
                </div>
                <input type="text" value={menuDescription} onChange={(e) => setMenuDescription(e.target.value)} placeholder="Description" className="w-full border rounded px-3 py-2 text-sm" />
                <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={menuAvailable} onChange={(e) => setMenuAvailable(e.target.checked)} /> Available</label>
                {menuNotice ? <p className="text-xs text-emerald-700">{menuNotice}</p> : null}
                <div className="flex gap-2">
                  <button type="submit" className="flex-1 bg-[#19191a] text-white text-xs font-semibold uppercase py-2.5 rounded cursor-pointer">
                    {editingMenuId ? 'Update Menu Item' : 'Save Menu Item'}
                  </button>
                  {editingMenuId && (
                    <button type="button" onClick={resetMenuForm} className="border text-xs font-semibold px-4 py-2.5 rounded cursor-pointer">
                      Cancel
                    </button>
                  )}
                </div>
              </form>
              <div className="lg:col-span-7 bg-white border rounded-xl divide-y">
                {menuChartItems.map((item) => (
                  <div key={item.id} className="p-4 flex justify-between items-center gap-3">
                    <div>
                      <p className="font-semibold text-sm">{item.name}</p>
                      <p className="text-xs text-stone-500">{item.department} · {formatMoneyFromNGN(item.priceNGN, currency)}</p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingMenuId(item.id);
                          setMenuName(item.name);
                          setMenuDepartment(item.department);
                          setMenuPriceNGN(String(item.priceNGN));
                          setMenuDescription(item.description);
                          setMenuAvailable(item.isAvailable);
                        }}
                        className="text-xs border rounded px-2.5 py-1 cursor-pointer"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        disabled={menuBusyId === item.id}
                        onClick={() => void handleDeleteMenuItem(item)}
                        className="text-xs border border-rose-300 bg-rose-50 text-rose-700 rounded px-2.5 py-1 cursor-pointer disabled:opacity-50"
                      >
                        {menuBusyId === item.id ? 'Deleting...' : 'Delete'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {effectivePage === 'inventory' && (
            <div className="bg-white border rounded-xl overflow-x-auto">
              <p className="p-3 text-xs text-stone-500">Catalog items: {stockItemList.length}</p>
              <table className="w-full text-left text-sm">
                <thead className="bg-stone-100 text-xs uppercase">
                  <tr><th className="py-3 px-4">SKU</th><th className="py-3 px-4">Item</th><th className="py-3 px-4">Branch</th><th className="py-3 px-4 text-right">Stock</th></tr>
                </thead>
                <tbody className="divide-y">
                  {filteredInventory.map((i) => (
                    <tr key={i.id}><td className="py-2.5 px-4 font-mono text-xs">{i.sku}</td><td className="py-2.5 px-4">{i.name}</td><td className="py-2.5 px-4">{i.location}</td><td className="py-2.5 px-4 text-right font-semibold">{i.quantity} {i.unitLabel}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {effectivePage === 'purchase' && (
            <div className="bg-white border rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    ['supplier', '1. Supplier'],
                    ['suppliers', `2. Suppliers (${suppliers.length})`],
                    ['purchase-orders', `3. POs (${purchaseOrders.length})`],
                    ['invoices', `4. Invoices (${purchaseInvoices.length})`],
                    ['payments', `5. Payments (${supplierPayments.length})`],
                    ['returns', `6. Returns (${purchaseReturns.length})`],
                    ['credit-notes', `7. Credit Notes (${creditNotes.length})`],
                  ] as Array<[PurchaseSubTabId, string]>
                ).map(([id, label]) => (
                  <button key={id} type="button" onClick={() => setPurchaseSubTab(id)} className={`px-3 py-1.5 rounded text-xs font-semibold cursor-pointer ${purchaseSubTab === id ? 'bg-[#19191a] text-white' : 'bg-stone-100'}`}>{label}</button>
                ))}
              </div>
              {purchaseSubTab === 'purchase-orders' && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const res = await fetchWithTimeout('/api/purchase', {
                      method: 'POST',
                      headers: tenantHeaders({ 'Content-Type': 'application/json' }),
                      body: JSON.stringify({
                        kind: 'PURCHASE_ORDER',
                        purchaseOrder: {
                          supplierId: suppliers[0]?.id ?? 'SUP-1',
                          supplierName: suppliers[0]?.name ?? 'Supplier',
                          location: poLocation,
                          itemsSummary: poItemsSummary.trim(),
                          totalAmountNGN: Number(poAmountNGN) || 0,
                          status: 'ORDERED',
                        },
                      }),
                    });
                    if (res.status === 401) {
                      handleUnauthorized();
                      return;
                    }
                    const data = await res.json().catch(() => ({}));
                    if (!res.ok) {
                      setPurchaseNotice(data.error || 'Could not persist PO.');
                      return;
                    }
                    const rec: PurchaseOrderRecord = data.purchaseOrder ?? {
                      id: `po-${Date.now()}`,
                      poNumber: `PO-${Date.now().toString().slice(-5)}`,
                      supplierId: suppliers[0]?.id ?? 'SUP-1',
                      supplierName: suppliers[0]?.name ?? 'Supplier',
                      location: poLocation,
                      itemsSummary: poItemsSummary.trim(),
                      totalAmountNGN: Number(poAmountNGN) || 0,
                      status: 'ORDERED',
                      createdAt: new Date().toISOString(),
                    };
                    setPurchaseOrders((prev) => [rec, ...prev]);
                    setPoItemsSummary('');
                    setPurchaseNotice(`Created ${rec.poNumber}.`);
                  }}
                  className="flex flex-wrap gap-2"
                >
                  <select value={poLocation} onChange={(e) => setPoLocation(e.target.value as LocationName)} className="border rounded px-3 py-2 text-sm">{allowedBranchLocations.map((l) => <option key={l} value={l}>{l}</option>)}</select>
                  <input type="text" value={poItemsSummary} onChange={(e) => setPoItemsSummary(e.target.value)} placeholder="Items" required className="border rounded px-3 py-2 text-sm flex-1" />
                  <input type="number" value={poAmountNGN} onChange={(e) => setPoAmountNGN(e.target.value)} className="border rounded px-3 py-2 text-sm w-32" />
                  <button type="submit" className="bg-[#19191a] text-white text-xs font-semibold uppercase px-4 py-2 rounded cursor-pointer">Create PO</button>
                </form>
              )}
              {purchaseNotice ? <p className="text-xs font-semibold text-emerald-700">{purchaseNotice}</p> : null}
            </div>
          )}

          {effectivePage === 'audit' && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">
                {AUDIT_ACTION_FILTERS.map((act) => (
                  <button key={act} type="button" onClick={() => setAuditActionFilter(act)} className={`px-3 py-1 rounded-full text-xs font-semibold cursor-pointer ${auditActionFilter === act ? 'bg-[#19191a] text-white' : 'bg-white border'}`}>{act}</button>
                ))}
              </div>
              <div className="bg-white border rounded-xl divide-y">
                {filteredAuditLogs.map((l) => (
                  <div key={l.id} className="p-4 text-xs"><p className="font-mono font-bold">{l.action} · {l.actorEmail}</p><p className="text-stone-600">{l.details}</p></div>
                ))}
              </div>
            </div>
          )}

          {effectivePage === 'staff' && (
            <div className="space-y-5">
              {activeSubscriptionPlan && (
                <div className="bg-white border rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span>
                    Staff quota: <strong>{staffUsers.length} / {activeSubscriptionPlan.maxStaff}</strong> users on{' '}
                    <strong>{activeSubscriptionPlan.plan}</strong>
                  </span>
                  {staffQuotaReached && (
                    <span className="font-semibold text-amber-800">Quota reached — upgrade plan to create new accounts</span>
                  )}
                </div>
              )}
              {staffNotice ? (
                <p className="text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-2.5">
                  {staffNotice}
                </p>
              ) : null}
              {staffError ? (
                <p className="text-xs font-semibold text-rose-800 bg-rose-50 border border-rose-200 rounded-lg px-4 py-2.5">
                  {staffError}
                </p>
              ) : null}

              {isSuperAdmin ? (
                <form
                  onSubmit={handleCreateStaffUser}
                  autoComplete="off"
                  className="bg-white border rounded-xl p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end"
                >
                  <input
                    type="text"
                    name="new_staff_name"
                    autoComplete="off"
                    value={newStaffName}
                    onChange={(e) => setNewStaffName(e.target.value)}
                    placeholder="Full name"
                    required
                    className="border rounded px-3 py-2 text-sm"
                  />
                  <input
                    ref={newStaffEmailInputRef}
                    type="email"
                    name="new_staff_email"
                    autoComplete="off"
                    value={newStaffEmail}
                    onChange={(e) => setNewStaffEmail(e.target.value)}
                    placeholder="Staff email"
                    required
                    className="border rounded px-3 py-2 text-sm"
                  />
                  <input
                    type="password"
                    name="new_staff_password"
                    autoComplete="new-password"
                    value={newStaffPassword}
                    onChange={(e) => setNewStaffPassword(e.target.value)}
                    placeholder="Password (8+ chars)"
                    minLength={8}
                    required
                    className="border rounded px-3 py-2 text-sm"
                  />
                  <select
                    value={newStaffRole}
                    onChange={(e) => setNewStaffRole(e.target.value as StaffRole)}
                    className="border rounded px-3 py-2 text-sm"
                  >
                    {STAFF_ROLES.map((r) => (
                      <option key={r} value={r}>{r}</option>
                    ))}
                  </select>
                  <select
                    value={newStaffLocation}
                    onChange={(e) => setNewStaffLocation(e.target.value as LocationName | 'ALL')}
                    className="border rounded px-3 py-2 text-sm"
                  >
                    <option value="ALL">ALL</option>
                    {branchLocations.map((loc) => (
                      <option key={loc} value={loc}>{loc}</option>
                    ))}
                  </select>
                  <button
                    type="submit"
                    disabled={creatingStaff}
                    className="bg-[#19191a] text-white text-xs font-semibold uppercase px-4 py-2.5 rounded cursor-pointer disabled:opacity-50"
                  >
                    {creatingStaff ? 'Saving...' : 'Create User'}
                  </button>
                </form>
              ) : (
                <p className="text-xs text-stone-600 bg-amber-50 border border-amber-200 rounded-lg px-4 py-2.5">
                  Only a <strong>SUPER_ADMIN</strong> can create, edit, reset passwords, or delete staff accounts.
                </p>
              )}

              <div className="bg-white border rounded-xl divide-y">
                {staffUsers.map((u) => (
                  <div key={u.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm">
                    <div>
                      <p className="font-semibold">
                        {u.fullName}{' '}
                        <span className="font-normal text-stone-500">({u.email})</span>
                      </p>
                      <p className="text-xs text-stone-500">
                        {u.role} · {u.location} · {u.isActive === false ? 'Inactive' : 'Active'}
                      </p>
                    </div>
                    {isSuperAdmin && (
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => openEditStaff(u)}
                          className="border rounded px-3 py-1.5 text-xs font-semibold hover:bg-stone-50 cursor-pointer"
                        >
                          Edit Profile
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setPasswordTargetUser(u);
                            setNextStaffPassword('');
                          }}
                          className="border rounded px-3 py-1.5 text-xs font-semibold hover:bg-stone-50 cursor-pointer"
                        >
                          Change Password
                        </button>
                        <button
                          type="button"
                          disabled={deletingStaffId === u.id}
                          onClick={() => void handleDeleteStaffUser(u)}
                          className="border border-rose-300 bg-rose-50 text-rose-700 rounded px-3 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-50"
                        >
                          {deletingStaffId === u.id ? 'Deleting...' : 'Delete'}
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {editingStaff && (
                <form
                  onSubmit={handleUpdateStaffProfile}
                  className="bg-white border-2 border-[#dfa974] rounded-xl p-5 space-y-3 max-w-2xl"
                >
                  <h3 className="font-serif text-lg font-bold">Edit Profile — {editingStaff.email}</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      type="text"
                      value={editStaffName}
                      onChange={(e) => setEditStaffName(e.target.value)}
                      placeholder="Full name"
                      required
                      className="border rounded px-3 py-2 text-sm"
                    />
                    <input
                      type="email"
                      value={editStaffEmail}
                      onChange={(e) => setEditStaffEmail(e.target.value)}
                      placeholder="Email"
                      required
                      className="border rounded px-3 py-2 text-sm"
                    />
                    <select
                      value={editStaffRole}
                      onChange={(e) => setEditStaffRole(e.target.value as StaffRole)}
                      className="border rounded px-3 py-2 text-sm"
                    >
                      {STAFF_ROLES.map((r) => (
                        <option key={r} value={r}>{r}</option>
                      ))}
                    </select>
                    <select
                      value={editStaffLocation}
                      onChange={(e) => setEditStaffLocation(e.target.value as LocationName | 'ALL')}
                      className="border rounded px-3 py-2 text-sm"
                    >
                      <option value="ALL">ALL</option>
                      {branchLocations.map((loc) => (
                        <option key={loc} value={loc}>{loc}</option>
                      ))}
                    </select>
                  </div>
                  <label className="flex items-center gap-2 text-xs font-semibold">
                    <input
                      type="checkbox"
                      checked={editStaffActive}
                      onChange={(e) => setEditStaffActive(e.target.checked)}
                    />
                    Account Active
                  </label>
                  <div className="flex gap-2">
                    <button type="submit" disabled={updatingStaff} className="bg-[#19191a] text-white text-xs font-semibold uppercase px-4 py-2 rounded cursor-pointer disabled:opacity-50">
                      {updatingStaff ? 'Saving...' : 'Save Changes'}
                    </button>
                    <button type="button" onClick={() => setEditingStaff(null)} className="border text-xs px-4 py-2 rounded cursor-pointer">
                      Cancel
                    </button>
                  </div>
                </form>
              )}

              {passwordTargetUser && (
                <form
                  onSubmit={handleAdminChangePassword}
                  className="bg-white border-2 border-[#19191a] rounded-xl p-5 space-y-3 max-w-md"
                >
                  <h3 className="font-serif text-lg font-bold">Change Password — {passwordTargetUser.email}</h3>
                  <input
                    type="password"
                    value={nextStaffPassword}
                    onChange={(e) => setNextStaffPassword(e.target.value)}
                    placeholder="New password (8+ chars)"
                    minLength={8}
                    required
                    className="w-full border rounded px-3 py-2 text-sm"
                  />
                  <div className="flex gap-2">
                    <button type="submit" disabled={passwordBusy} className="bg-[#19191a] text-white text-xs font-semibold uppercase px-4 py-2 rounded cursor-pointer disabled:opacity-50">
                      {passwordBusy ? 'Updating...' : 'Update Password'}
                    </button>
                    <button type="button" onClick={() => setPasswordTargetUser(null)} className="border text-xs px-4 py-2 rounded cursor-pointer">
                      Cancel
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {effectivePage === 'messages' && (
            <div className="bg-white border rounded-xl p-5 space-y-4">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  await sendInternalMessage({ recipientEmail: msgRecipient, location: msgLocation, subject: msgSubject, body: msgBody });
                  setMsgBody('');
                  setMsgStatus('Sent.');
                  void loadInternalMessages();
                }}
                className="flex flex-wrap gap-2"
              >
                <input type="text" value={msgRecipient} onChange={(e) => setMsgRecipient(e.target.value)} className="border rounded px-3 py-2 text-sm" />
                <input type="text" value={msgSubject} onChange={(e) => setMsgSubject(e.target.value)} className="border rounded px-3 py-2 text-sm" />
                <input type="text" value={msgBody} onChange={(e) => setMsgBody(e.target.value)} placeholder="Message" required className="border rounded px-3 py-2 text-sm flex-1" />
                <button type="submit" className="bg-[#19191a] text-white text-xs font-semibold uppercase px-4 py-2 rounded cursor-pointer">Send</button>
              </form>
              {msgStatus ? <p className="text-xs text-emerald-700">{msgStatus}</p> : null}
              <div className="divide-y">
                {filteredInternalMessages.map((m) => (
                  <div key={m.id} className="py-3 text-xs"><p className="font-bold">{m.subject} · {m.senderEmail}</p><p>{m.body}</p></div>
                ))}
              </div>
            </div>
          )}

          {effectivePage === 'permissions' && activeStaff.role === 'SUPER_ADMIN' && (
            <form onSubmit={handleSaveRolePermissions} className="bg-white border rounded-xl p-6 space-y-4">
              <div className="flex flex-wrap gap-2">
                {CONFIGURABLE_STAFF_ROLES.map((role) => (
                  <button key={role} type="button" onClick={() => handleSelectConfigRole(role)} className={`px-3 py-1.5 rounded text-xs font-semibold cursor-pointer ${selectedConfigRole === role ? 'bg-[#19191a] text-white' : 'bg-stone-100'}`}>{role}</button>
                ))}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <p className="text-xs font-bold uppercase text-stone-500">Sidebar Pages</p>
                  {UNIQUE_SIDEBAR_PERMISSION_PAGES.map((p) => {
                    const perm = p.permission as RbacPermission;
                    return (
                      <label key={perm} className="flex items-center gap-2 text-xs">
                        <input type="checkbox" checked={draftPermissions.includes(perm)} onChange={() => handleToggleDraftPermission(perm)} />
                        {p.title}
                      </label>
                    );
                  })}
                </div>
                <div className="space-y-1.5">
                  <p className="text-xs font-bold uppercase text-stone-500">Action Permissions</p>
                  {UNIQUE_ACTION_PERMISSIONS.map((perm) => (
                    <label key={perm} className="flex items-center gap-2 text-xs">
                      <input type="checkbox" checked={draftPermissions.includes(perm)} onChange={() => handleToggleDraftPermission(perm)} />
                      {perm}
                    </label>
                  ))}
                </div>
              </div>
              {permissionMessage ? <p className="text-xs text-emerald-700 font-semibold">{permissionMessage}</p> : null}
              <button type="submit" className="bg-[#dfa974] text-white text-xs font-semibold uppercase px-5 py-2.5 rounded cursor-pointer">Save {selectedConfigRole} Permissions</button>
            </form>
          )}
        </main>
      </div>

      <DuplicateAccountDialog
        open={Boolean(duplicateAccountDialog)}
        info={duplicateAccountDialog}
        onClose={() => setDuplicateAccountDialog(null)}
        onEditExisting={(existing) => {
          const matched =
            staffUsers.find(
              (u) =>
                (existing.id && u.id === existing.id) ||
                (existing.email &&
                  u.email.toLowerCase() === existing.email.toLowerCase())
            ) ?? null;
          if (matched) {
            openEditStaff(matched);
          } else if (existing.email) {
            openEditStaff({
              id: existing.id || '',
              fullName: existing.fullName || duplicateAccountDialog?.fullName || '',
              email: existing.email,
              role: (existing.role as StaffRole) || 'RECEPTIONIST',
              location: (existing.location as LocationName | 'ALL') || 'Abuja',
              isActive: existing.isActive !== false,
              createdAt: existing.createdAt || '',
            });
          }
        }}
        onUseDifferentEmail={() => {
          setNewStaffEmail('');
          window.requestAnimationFrame(() => newStaffEmailInputRef.current?.focus());
        }}
      />

      {myProfileOpen && activeStaff && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-md w-full shadow-2xl border overflow-hidden">
            <div className="bg-[#19191a] text-white px-5 py-4 flex items-center justify-between">
              <div>
                <p className="text-[10px] uppercase tracking-[0.2em] text-[#dfa974] font-bold">
                  {activeStaff.role} &bull; {activeStaff.location}
                </p>
                <h3 className="font-serif text-lg font-bold">My Account</h3>
              </div>
              <button
                type="button"
                onClick={() => setMyProfileOpen(false)}
                className="text-stone-300 hover:text-white text-2xl leading-none cursor-pointer"
              >
                &times;
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="flex gap-2 border-b pb-3">
                <button
                  type="button"
                  onClick={() => {
                    setMyProfileTab('PROFILE');
                    setMyProfileError(null);
                    setMyProfileNotice(null);
                  }}
                  className={`px-3 py-1.5 rounded text-xs font-semibold cursor-pointer ${
                    myProfileTab === 'PROFILE' ? 'bg-[#19191a] text-white' : 'bg-stone-100 text-stone-700'
                  }`}
                >
                  Edit Profile
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMyProfileTab('PASSWORD');
                    setMyProfileError(null);
                    setMyProfileNotice(null);
                  }}
                  className={`px-3 py-1.5 rounded text-xs font-semibold cursor-pointer ${
                    myProfileTab === 'PASSWORD' ? 'bg-[#19191a] text-white' : 'bg-stone-100 text-stone-700'
                  }`}
                >
                  Change Password
                </button>
              </div>

              {myProfileError ? (
                <p className="text-xs font-semibold text-rose-800 bg-rose-50 border border-rose-200 rounded p-2.5">
                  {myProfileError}
                </p>
              ) : null}
              {myProfileNotice ? (
                <p className="text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded p-2.5">
                  {myProfileNotice}
                </p>
              ) : null}

              {myProfileTab === 'PROFILE' ? (
                <form onSubmit={handleSaveMyProfile} className="space-y-3">
                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">Full Name</label>
                    <input
                      type="text"
                      value={myProfileName}
                      onChange={(e) => setMyProfileName(e.target.value)}
                      required
                      className="w-full border rounded px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">Email Address</label>
                    <input
                      type="email"
                      value={myProfileEmail}
                      onChange={(e) => setMyProfileEmail(e.target.value)}
                      required
                      className="w-full border rounded px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setMyProfileOpen(false)}
                      className="border text-xs font-semibold px-4 py-2 rounded cursor-pointer"
                    >
                      Close
                    </button>
                    <button
                      type="submit"
                      disabled={myProfileBusy}
                      className="bg-[#dfa974] text-white text-xs font-semibold uppercase px-4 py-2 rounded cursor-pointer disabled:opacity-50"
                    >
                      {myProfileBusy ? 'Saving...' : 'Save Profile'}
                    </button>
                  </div>
                </form>
              ) : (
                <form onSubmit={handleChangeMyPassword} className="space-y-3">
                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">New Password</label>
                    <input
                      type="password"
                      value={myNewPassword}
                      onChange={(e) => setMyNewPassword(e.target.value)}
                      minLength={8}
                      required
                      placeholder="Minimum 8 characters"
                      className="w-full border rounded px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">Confirm New Password</label>
                    <input
                      type="password"
                      value={myConfirmPassword}
                      onChange={(e) => setMyConfirmPassword(e.target.value)}
                      minLength={8}
                      required
                      placeholder="Re-enter new password"
                      className="w-full border rounded px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setMyProfileOpen(false)}
                      className="border text-xs font-semibold px-4 py-2 rounded cursor-pointer"
                    >
                      Close
                    </button>
                    <button
                      type="submit"
                      disabled={myProfileBusy}
                      className="bg-[#19191a] text-white text-xs font-semibold uppercase px-4 py-2 rounded cursor-pointer disabled:opacity-50"
                    >
                      {myProfileBusy ? 'Updating...' : 'Update Password'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {selectedBooking && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
          <div
            ref={folioDialogRef}
            style={{
              transform: `translate3d(${folioOffset.x}px, ${folioOffset.y}px, 0)`,
              ...(folioSize
                ? {
                    width: `${folioSize.width}px`,
                    height: `${folioSize.height}px`,
                    maxWidth: 'calc(100vw - 1rem)',
                    maxHeight: 'calc(100vh - 1rem)',
                  }
                : {}),
            }}
            className="relative bg-white rounded-xl max-w-xl w-full shadow-2xl border overflow-y-auto flex flex-col"
          >
            <div onPointerDown={handleFolioPointerDown} className={`bg-[#19191a] text-white px-5 py-3.5 flex justify-between items-center select-none touch-none sticky top-0 z-10 ${isFolioDragging ? 'cursor-grabbing' : 'cursor-grab'}`}>
              <span className="font-mono text-sm font-bold">{selectedBooking.bookingReference}</span>
              <button type="button" onPointerDown={(e) => e.stopPropagation()} onClick={() => setSelectedBooking(null)} className="text-xl cursor-pointer">&times;</button>
            </div>
            <div className="p-5 space-y-3 text-sm flex-1">
              <p><strong>Guest:</strong> {selectedBooking.guest.fullName}</p>
              <p><strong>Unit:</strong> {selectedBooking.unit.name} ({selectedBooking.unit.location})</p>
              <p><strong>Open Service Tickets:</strong> {openFolioTicketsCount}</p>
              <p><strong>Billed Service:</strong> {billServiceToStay ? formatMoneyFromNGN(folioServiceTotalNGN, currency) : 'Complimentary'}</p>
              <p><strong>Paid Upfront:</strong> {formatMoneyFromNGN(folioPaidUpfrontTotalNGN, currency)}</p>
              <div className="flex flex-wrap gap-2 pt-2">
                <button type="button" onClick={() => setBillServiceToStay((v) => !v)} className="border rounded px-3 py-1.5 text-xs cursor-pointer">Toggle Billing</button>
                <button type="button" onClick={() => void handleCopyFolioSummary()} className="border rounded px-3 py-1.5 text-xs cursor-pointer">Copy Summary</button>
                <button type="button" onClick={() => setSelectedBooking(null)} className="bg-[#19191a] text-white rounded px-4 py-1.5 text-xs cursor-pointer">Close</button>
              </div>
              {folioCopiedMsg ? <p className="text-xs text-emerald-700">{folioCopiedMsg}</p> : null}
            </div>
            <div
              onPointerDown={handleFolioResizePointerDown}
              title="Drag corner to resize folio popup"
              aria-label="Resize folio modal"
              className="self-end sticky bottom-0 w-7 h-7 flex items-center justify-center bg-stone-200/90 hover:bg-[#dfa974] text-stone-700 hover:text-white rounded-tl-lg select-none touch-none cursor-nwse-resize"
            >
              &#8690;
            </div>
          </div>
        </div>
      )}
    </div>
  );
}