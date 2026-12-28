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
import { InventoryItem, LocationName, StaffRole } from '@/types/booking';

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

export interface ApiSupplierRecord {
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

export interface ApiPurchaseOrderRecord {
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

export interface ApiPurchaseInvoiceLineItem {
  id: string;
  sku: string;
  name: string;
  department: InventoryItem['department'];
  location: LocationName;
  quantity: number;
  unitPriceNGN: number;
  unitLabel: string;
}

export interface ApiPurchaseInvoiceRecord {
  id: string;
  invoiceNumber: string;
  poNumber: string;
  supplierId: string;
  supplierName: string;
  location: LocationName;
  items: ApiPurchaseInvoiceLineItem[];
  amountNGN: number;
  dueDate: string;
  status: 'UNPAID' | 'PARTIAL' | 'PAID';
  stockAddedAtSave: boolean;
  billedAndDeducted: boolean;
  createdAt: string;
}

export interface ApiSupplierPaymentRecord {
  id: string;
  paymentRef: string;
  invoiceNumber: string;
  supplierId: string;
  supplierName: string;
  method: 'Bank Transfer' | 'Paystack' | 'Flutterwave' | 'Stripe' | 'Cash';
  amountNGN: number;
  paidAt: string;
}

export interface ApiPurchaseReturnRecord {
  id: string;
  returnNumber: string;
  poNumber: string;
  supplierId: string;
  supplierName: string;
  location: LocationName;
  itemsSummary: string;
  refundAmountNGN: number;
  reason: string;
  createdAt: string;
}

export interface ApiSupplierCreditNoteRecord {
  id: string;
  creditNoteNumber: string;
  returnNumber: string;
  supplierId: string;
  supplierName: string;
  amountNGN: number;
  status: 'OPEN' | 'APPLIED';
  createdAt: string;
}

interface PurchaseSnapshot {
  suppliers: ApiSupplierRecord[];
  purchaseOrders: ApiPurchaseOrderRecord[];
  purchaseInvoices: ApiPurchaseInvoiceRecord[];
  supplierPayments: ApiSupplierPaymentRecord[];
  purchaseReturns: ApiPurchaseReturnRecord[];
  creditNotes: ApiSupplierCreditNoteRecord[];
}

let purchaseSeq = 1;
function nextPurchaseSeq(): number {
  purchaseSeq += 1;
  return purchaseSeq;
}

const purchaseStoresByTenant = new Map<string, PurchaseSnapshot>();

function getTenantPurchaseStore(tenantId: string): PurchaseSnapshot {
  const existing = purchaseStoresByTenant.get(tenantId);
  if (existing) return existing;
  const created: PurchaseSnapshot = {
    suppliers: [],
    purchaseOrders: [],
    purchaseInvoices: [],
    supplierPayments: [],
    purchaseReturns: [],
    creditNotes: [],
  };
  purchaseStoresByTenant.set(tenantId, created);
  return created;
}

function toIsoString(val: unknown): string {
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'string' && val.trim()) return val;
  return new Date().toISOString();
}

function parseInvoiceItems(raw: unknown): ApiPurchaseInvoiceLineItem[] {
  if (Array.isArray(raw)) {
    return raw as ApiPurchaseInvoiceLineItem[];
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed)
        ? (parsed as ApiPurchaseInvoiceLineItem[])
        : [];
    } catch {
      return [];
    }
  }
  return [];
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

async function tryPersistSupplierToMySql(
  tenantId: string,
  rec: ApiSupplierRecord
): Promise<boolean> {
  const res = await withDb(async (exec) => {
    try {
      await exec.execute(
        `INSERT INTO suppliers (
          id, tenant_id, code, name, contact_person, email, phone, location, category, payment_terms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          name = VALUES(name),
          contact_person = VALUES(contact_person),
          email = VALUES(email),
          phone = VALUES(phone),
          location = VALUES(location),
          category = VALUES(category),
          payment_terms = VALUES(payment_terms)`,
        [
          rec.id,
          tenantId,
          rec.code,
          rec.name,
          rec.contactPerson,
          rec.email,
          rec.phone,
          rec.location,
          rec.category,
          rec.paymentTerms,
        ]
      );
      return true;
    } catch {
      return false;
    }
  });
  return Boolean(res);
}

async function tryPersistPurchaseOrderToMySql(
  tenantId: string,
  rec: ApiPurchaseOrderRecord
): Promise<boolean> {
  const res = await withDb(async (exec) => {
    try {
      await exec.execute(
        `INSERT INTO purchase_orders (
          id, tenant_id, po_number, supplier_id, supplier_name, location, items_summary, total_amount_ngn, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          items_summary = VALUES(items_summary),
          total_amount_ngn = VALUES(total_amount_ngn),
          status = VALUES(status)`,
        [
          rec.id,
          tenantId,
          rec.poNumber,
          rec.supplierId,
          rec.supplierName,
          rec.location,
          rec.itemsSummary,
          rec.totalAmountNGN,
          rec.status,
        ]
      );
      return true;
    } catch {
      return false;
    }
  });
  return Boolean(res);
}

async function tryPersistPurchaseInvoiceToMySql(
  tenantId: string,
  rec: ApiPurchaseInvoiceRecord
): Promise<boolean> {
  const res = await withDb(async (exec) => {
    try {
      await exec.execute(
        `INSERT INTO purchase_invoices (
          id, tenant_id, invoice_number, po_number, supplier_id, supplier_name, location,
          items_json, amount_ngn, due_date, status, stock_added_at_save, billed_and_deducted
        ) VALUES (?, ?, ?, ?, ?, ?, ?, CAST(? AS JSON), ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          items_json = VALUES(items_json),
          amount_ngn = VALUES(amount_ngn),
          status = VALUES(status),
          billed_and_deducted = VALUES(billed_and_deducted)`,
        [
          rec.id,
          tenantId,
          rec.invoiceNumber,
          rec.poNumber,
          rec.supplierId,
          rec.supplierName,
          rec.location,
          JSON.stringify(rec.items),
          rec.amountNGN,
          rec.dueDate,
          rec.status,
          rec.stockAddedAtSave ? 1 : 0,
          rec.billedAndDeducted ? 1 : 0,
        ]
      );
      return true;
    } catch {
      return false;
    }
  });
  return Boolean(res);
}

async function tryPersistSupplierPaymentToMySql(
  tenantId: string,
  rec: ApiSupplierPaymentRecord
): Promise<boolean> {
  const res = await withDb(async (exec) => {
    try {
      await exec.execute(
        `INSERT INTO supplier_payments (
          id, tenant_id, payment_ref, invoice_number, supplier_id, supplier_name, method, amount_ngn
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          rec.id,
          tenantId,
          rec.paymentRef,
          rec.invoiceNumber,
          rec.supplierId,
          rec.supplierName,
          rec.method,
          rec.amountNGN,
        ]
      );
      return true;
    } catch {
      return false;
    }
  });
  return Boolean(res);
}

async function tryPersistPurchaseReturnToMySql(
  tenantId: string,
  rec: ApiPurchaseReturnRecord
): Promise<boolean> {
  const res = await withDb(async (exec) => {
    try {
      await exec.execute(
        `INSERT INTO purchase_returns (
          id, tenant_id, return_number, po_number, supplier_id, supplier_name, location, items_summary, refund_amount_ngn, reason
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          rec.id,
          tenantId,
          rec.returnNumber,
          rec.poNumber,
          rec.supplierId,
          rec.supplierName,
          rec.location,
          rec.itemsSummary,
          rec.refundAmountNGN,
          rec.reason,
        ]
      );
      return true;
    } catch {
      return false;
    }
  });
  return Boolean(res);
}

async function tryPersistCreditNoteToMySql(
  tenantId: string,
  rec: ApiSupplierCreditNoteRecord
): Promise<boolean> {
  const res = await withDb(async (exec) => {
    try {
      await exec.execute(
        `INSERT INTO supplier_credit_notes (
          id, tenant_id, credit_note_number, return_number, supplier_id, supplier_name, amount_ngn, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          status = VALUES(status)`,
        [
          rec.id,
          tenantId,
          rec.creditNoteNumber,
          rec.returnNumber,
          rec.supplierId,
          rec.supplierName,
          rec.amountNGN,
          rec.status,
        ]
      );
      return true;
    } catch {
      return false;
    }
  });
  return Boolean(res);
}

async function safeQueryRows<T extends RowDataPacket>(
  exec: DbExecutor,
  sql: string,
  params: ReadonlyArray<unknown>
): Promise<T[] | null> {
  try {
    const [rows] = await exec.query<T[]>(sql, params);
    return Array.isArray(rows) ? rows : null;
  } catch {
    return null;
  }
}

async function tryLoadPurchaseFromMySql(tenantId: string): Promise<{
  snapshot: PurchaseSnapshot;
  loadedFromDatabase: boolean;
} | null> {
  return withDb(async (exec) => {
    const [
      supplierRows,
      poRows,
      invoiceRows,
      paymentRows,
      returnRows,
      creditRows,
    ] = await Promise.all([
      safeQueryRows<RowDataPacket>(
        exec,
        `SELECT id, code, name, contact_person, email, phone, location, category, payment_terms, created_at
         FROM suppliers WHERE tenant_id = ? ORDER BY created_at DESC`,
        [tenantId]
      ),
      safeQueryRows<RowDataPacket>(
        exec,
        `SELECT id, po_number, supplier_id, supplier_name, location, items_summary, total_amount_ngn, status, created_at
         FROM purchase_orders WHERE tenant_id = ? ORDER BY created_at DESC`,
        [tenantId]
      ),
      safeQueryRows<RowDataPacket>(
        exec,
        `SELECT id, invoice_number, po_number, supplier_id, supplier_name, location,
                items_json, amount_ngn, due_date, status, stock_added_at_save, billed_and_deducted, created_at
         FROM purchase_invoices WHERE tenant_id = ? ORDER BY created_at DESC`,
        [tenantId]
      ),
      safeQueryRows<RowDataPacket>(
        exec,
        `SELECT id, payment_ref, invoice_number, supplier_id, supplier_name, method, amount_ngn, paid_at
         FROM supplier_payments WHERE tenant_id = ? ORDER BY paid_at DESC`,
        [tenantId]
      ),
      safeQueryRows<RowDataPacket>(
        exec,
        `SELECT id, return_number, po_number, supplier_id, supplier_name, location, items_summary, refund_amount_ngn, reason, created_at
         FROM purchase_returns WHERE tenant_id = ? ORDER BY created_at DESC`,
        [tenantId]
      ),
      safeQueryRows<RowDataPacket>(
        exec,
        `SELECT id, credit_note_number, return_number, supplier_id, supplier_name, amount_ngn, status, created_at
         FROM supplier_credit_notes WHERE tenant_id = ? ORDER BY created_at DESC`,
        [tenantId]
      ),
    ]);

    const anyTableReadable =
      supplierRows !== null ||
      poRows !== null ||
      invoiceRows !== null ||
      paymentRows !== null ||
      returnRows !== null ||
      creditRows !== null;

    if (!anyTableReadable) return null;

    const suppliers: ApiSupplierRecord[] = (supplierRows ?? []).map((r) => ({
      id: String(r.id),
      code: String(r.code),
      name: String(r.name),
      contactPerson: String(r.contact_person ?? 'Procurement Desk'),
      email: String(r.email ?? 'supply@abmatos.com'),
      phone: String(r.phone ?? 'N/A'),
      location: String(r.location ?? 'ALL') as LocationName | 'ALL',
      category: String(r.category ?? 'General Supply'),
      paymentTerms: String(r.payment_terms ?? 'Net 14'),
      createdAt: toIsoString(r.created_at),
    }));

    const purchaseOrders: ApiPurchaseOrderRecord[] = (poRows ?? []).map((r) => ({
      id: String(r.id),
      poNumber: String(r.po_number),
      supplierId: String(r.supplier_id ?? ''),
      supplierName: String(r.supplier_name ?? ''),
      location: String(r.location ?? 'Abuja') as LocationName,
      itemsSummary: String(r.items_summary ?? ''),
      totalAmountNGN: Number(r.total_amount_ngn ?? 0),
      status: String(r.status ?? 'ORDERED') as ApiPurchaseOrderRecord['status'],
      createdAt: toIsoString(r.created_at),
    }));

    const purchaseInvoices: ApiPurchaseInvoiceRecord[] = (invoiceRows ?? []).map(
      (r) => ({
        id: String(r.id),
        invoiceNumber: String(r.invoice_number),
        poNumber: String(r.po_number ?? ''),
        supplierId: String(r.supplier_id ?? ''),
        supplierName: String(r.supplier_name ?? ''),
        location: String(r.location ?? 'Abuja') as LocationName,
        items: parseInvoiceItems(r.items_json),
        amountNGN: Number(r.amount_ngn ?? 0),
        dueDate: String(r.due_date ?? '').slice(0, 10),
        status: String(r.status ?? 'UNPAID') as ApiPurchaseInvoiceRecord['status'],
        stockAddedAtSave: Boolean(Number(r.stock_added_at_save ?? 1)),
        billedAndDeducted: Boolean(Number(r.billed_and_deducted ?? 0)),
        createdAt: toIsoString(r.created_at),
      })
    );

    const supplierPayments: ApiSupplierPaymentRecord[] = (paymentRows ?? []).map(
      (r) => ({
        id: String(r.id),
        paymentRef: String(r.payment_ref),
        invoiceNumber: String(r.invoice_number ?? ''),
        supplierId: String(r.supplier_id ?? ''),
        supplierName: String(r.supplier_name ?? ''),
        method: String(
          r.method ?? 'Bank Transfer'
        ) as ApiSupplierPaymentRecord['method'],
        amountNGN: Number(r.amount_ngn ?? 0),
        paidAt: toIsoString(r.paid_at),
      })
    );

    const purchaseReturns: ApiPurchaseReturnRecord[] = (returnRows ?? []).map(
      (r) => ({
        id: String(r.id),
        returnNumber: String(r.return_number),
        poNumber: String(r.po_number ?? ''),
        supplierId: String(r.supplier_id ?? ''),
        supplierName: String(r.supplier_name ?? ''),
        location: String(r.location ?? 'Abuja') as LocationName,
        itemsSummary: String(r.items_summary ?? ''),
        refundAmountNGN: Number(r.refund_amount_ngn ?? 0),
        reason: String(r.reason ?? ''),
        createdAt: toIsoString(r.created_at),
      })
    );

    const creditNotes: ApiSupplierCreditNoteRecord[] = (creditRows ?? []).map(
      (r) => ({
        id: String(r.id),
        creditNoteNumber: String(r.credit_note_number),
        returnNumber: String(r.return_number ?? ''),
        supplierId: String(r.supplier_id ?? ''),
        supplierName: String(r.supplier_name ?? ''),
        amountNGN: Number(r.amount_ngn ?? 0),
        status: String(r.status ?? 'OPEN') as ApiSupplierCreditNoteRecord['status'],
        createdAt: toIsoString(r.created_at),
      })
    );

    return {
      snapshot: {
        suppliers,
        purchaseOrders,
        purchaseInvoices,
        supplierPayments,
        purchaseReturns,
        creditNotes,
      },
      loadedFromDatabase: true,
    };
  });
}

export async function GET(request: NextRequest) {
  const token = request.cookies.get(ADMIN_SESSION_COOKIE)?.value;
  const session = await verifyAdminSessionToken(token);
  if (!session) {
    return NextResponse.json(
      { error: 'Unauthorized: valid staff session required.' },
      { status: 401 }
    );
  }

  const sessionRole = session.role as StaffRole;
  if (!hasPermission(sessionRole, 'MANAGE_INVENTORY')) {
    return NextResponse.json(
      { error: 'Forbidden: insufficient privileges to view purchase records.' },
      { status: 403 }
    );
  }

  const ctx = await resolveTenantContext(request);
  const tenantId = ctx?.tenant.id ?? 'ten_abmato';

  const dbResult = await tryLoadPurchaseFromMySql(tenantId);
  if (dbResult) {
    return NextResponse.json(
      {
        tenantId,
        ...dbResult.snapshot,
        persistedToDatabase: dbResult.loadedFromDatabase,
      },
      { status: 200 }
    );
  }

  const store = getTenantPurchaseStore(tenantId);
  return NextResponse.json(
    {
      tenantId,
      ...store,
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
      kind?:
        | 'SUPPLIER'
        | 'PURCHASE_ORDER'
        | 'INVOICE'
        | 'PAYMENT'
        | 'RETURN'
        | 'CREDIT_NOTE';
      supplier?: Partial<ApiSupplierRecord>;
      purchaseOrder?: Partial<ApiPurchaseOrderRecord>;
      invoice?: Partial<ApiPurchaseInvoiceRecord>;
      payment?: Partial<ApiSupplierPaymentRecord>;
      purchaseReturn?: Partial<ApiPurchaseReturnRecord>;
      creditNote?: Partial<ApiSupplierCreditNoteRecord>;
    };

    const actorEmail = session.email;
    const actorRole = session.role as StaffRole;

    if (!hasPermission(actorRole, 'MANAGE_INVENTORY')) {
      recordAuditLog({
        actorEmail,
        actorRole,
        action: 'RBAC_DENIED_PURCHASE',
        entityType: 'INVENTORY',
        entityId: body.kind ?? 'PURCHASE',
        details: `Blocked purchase mutation (${body.kind ?? 'UNKNOWN'}) for role ${actorRole}.`,
      });
      return NextResponse.json(
        {
          error:
            'Forbidden: Your role does not have MANAGE_INVENTORY permission.',
        },
        { status: 403 }
      );
    }

    const ctx = await resolveTenantContext(request);
    const tenantId = ctx?.tenant.id ?? 'ten_abmato';
    const store = getTenantPurchaseStore(tenantId);

    const kind = body.kind;
    const seq = nextPurchaseSeq();
    const timestamp = new Date().toISOString();

    if (kind === 'SUPPLIER' && body.supplier?.name) {
      const location = (body.supplier.location || 'ALL') as LocationName | 'ALL';
      if (location !== 'ALL' && !(await isActiveTenantBranch(tenantId, location))) {
        return NextResponse.json(
          { error: `Location "${location}" is not an active branch for ${tenantId}.` },
          { status: 400 }
        );
      }

      const rec: ApiSupplierRecord = {
        id: body.supplier.id || `SUP-${seq}`,
        code: body.supplier.code || `ABM-SUP-${seq}`,
        name: body.supplier.name.trim(),
        contactPerson: body.supplier.contactPerson?.trim() || 'Procurement Desk',
        email: body.supplier.email?.trim() || 'supply@abmatos.com',
        phone: body.supplier.phone?.trim() || 'N/A',
        location,
        category: body.supplier.category?.trim() || 'General Supply',
        paymentTerms: body.supplier.paymentTerms?.trim() || 'Net 14',
        createdAt: timestamp,
      };
      store.suppliers.unshift(rec);
      const persistedToDatabase = await tryPersistSupplierToMySql(tenantId, rec);
      recordAuditLog({
        actorEmail,
        actorRole,
        action: 'SUPPLIER_CREATED',
        entityType: 'INVENTORY',
        entityId: rec.code,
        details: `[tenant:${tenantId}] Registered supplier ${rec.name} (${rec.code}) for ${rec.location}.`,
      });
      return NextResponse.json(
        { tenantId, supplier: rec, persistedToDatabase },
        { status: 201 }
      );
    }

    if (kind === 'PURCHASE_ORDER' && body.purchaseOrder?.itemsSummary) {
      const location = (body.purchaseOrder.location || 'Abuja') as LocationName;
      if (!(await isActiveTenantBranch(tenantId, location))) {
        return NextResponse.json(
          { error: `Location "${location}" is not an active branch for ${tenantId}.` },
          { status: 400 }
        );
      }

      const rec: ApiPurchaseOrderRecord = {
        id: body.purchaseOrder.id || `PO-${seq}`,
        poNumber: body.purchaseOrder.poNumber || `PO-2026-${1000 + seq}`,
        supplierId: body.purchaseOrder.supplierId || '',
        supplierName: body.purchaseOrder.supplierName || '',
        location,
        itemsSummary: body.purchaseOrder.itemsSummary.trim(),
        totalAmountNGN: Math.max(
          0,
          Math.round(Number(body.purchaseOrder.totalAmountNGN) || 0)
        ),
        status: body.purchaseOrder.status || 'ORDERED',
        createdAt: timestamp,
      };
      store.purchaseOrders.unshift(rec);
      const persistedToDatabase = await tryPersistPurchaseOrderToMySql(tenantId, rec);
      recordAuditLog({
        actorEmail,
        actorRole,
        action: 'PURCHASE_ORDER_CREATED',
        entityType: 'INVENTORY',
        entityId: rec.poNumber,
        details: `[tenant:${tenantId}] Created PO ${rec.poNumber} for ${rec.supplierName} (${rec.location}) — NGN ${rec.totalAmountNGN.toLocaleString()}.`,
      });
      return NextResponse.json(
        { tenantId, purchaseOrder: rec, persistedToDatabase },
        { status: 201 }
      );
    }

    if (kind === 'INVOICE' && body.invoice) {
      const location = (body.invoice.location || 'Abuja') as LocationName;
      if (!(await isActiveTenantBranch(tenantId, location))) {
        return NextResponse.json(
          { error: `Location "${location}" is not an active branch for ${tenantId}.` },
          { status: 400 }
        );
      }

      const items = Array.isArray(body.invoice.items) ? body.invoice.items : [];
      const amountNGN = items.reduce(
        (sum, it) =>
          sum + Number(it.quantity || 0) * Number(it.unitPriceNGN || 0),
        0
      );
      const rec: ApiPurchaseInvoiceRecord = {
        id: body.invoice.id || `PINV-${seq}`,
        invoiceNumber: body.invoice.invoiceNumber || `INV-ABM-${4000 + seq}`,
        poNumber: body.invoice.poNumber || '',
        supplierId: body.invoice.supplierId || '',
        supplierName: body.invoice.supplierName || '',
        location,
        items,
        amountNGN: Math.round(amountNGN),
        dueDate: body.invoice.dueDate || '2026-12-28',
        status: body.invoice.status || 'UNPAID',
        stockAddedAtSave: Boolean(body.invoice.stockAddedAtSave ?? true),
        billedAndDeducted: Boolean(body.invoice.billedAndDeducted ?? false),
        createdAt: timestamp,
      };
      store.purchaseInvoices.unshift(rec);
      const persistedToDatabase = await tryPersistPurchaseInvoiceToMySql(
        tenantId,
        rec
      );
      recordAuditLog({
        actorEmail,
        actorRole,
        action: 'PURCHASE_INVOICE_CREATED',
        entityType: 'INVENTORY',
        entityId: rec.invoiceNumber,
        details: `[tenant:${tenantId}] Created invoice ${rec.invoiceNumber} (${items.length} line item(s), NGN ${rec.amountNGN.toLocaleString()}) and added quantities to stock.`,
      });
      return NextResponse.json(
        { tenantId, invoice: rec, persistedToDatabase },
        { status: 201 }
      );
    }

    if (kind === 'PAYMENT' && body.payment) {
      const rec: ApiSupplierPaymentRecord = {
        id: body.payment.id || `SPAY-${seq}`,
        paymentRef: body.payment.paymentRef || `PAY-SUP-${seq}`,
        invoiceNumber: body.payment.invoiceNumber || '',
        supplierId: body.payment.supplierId || '',
        supplierName: body.payment.supplierName || '',
        method: body.payment.method || 'Bank Transfer',
        amountNGN: Math.max(
          0,
          Math.round(Number(body.payment.amountNGN) || 0)
        ),
        paidAt: timestamp,
      };
      store.supplierPayments.unshift(rec);
      const persistedToDatabase = await tryPersistSupplierPaymentToMySql(
        tenantId,
        rec
      );
      recordAuditLog({
        actorEmail,
        actorRole,
        action: 'SUPPLIER_PAYMENT_RECORDED',
        entityType: 'INVENTORY',
        entityId: rec.paymentRef,
        details: `[tenant:${tenantId}] Recorded payment ${rec.paymentRef} (NGN ${rec.amountNGN.toLocaleString()}) via ${rec.method} for ${rec.invoiceNumber}.`,
      });
      return NextResponse.json(
        { tenantId, payment: rec, persistedToDatabase },
        { status: 201 }
      );
    }

    if (kind === 'RETURN' && body.purchaseReturn?.itemsSummary) {
      const location = (body.purchaseReturn.location || 'Abuja') as LocationName;
      if (!(await isActiveTenantBranch(tenantId, location))) {
        return NextResponse.json(
          { error: `Location "${location}" is not an active branch for ${tenantId}.` },
          { status: 400 }
        );
      }

      const rec: ApiPurchaseReturnRecord = {
        id: body.purchaseReturn.id || `PRET-${seq}`,
        returnNumber: body.purchaseReturn.returnNumber || `RET-2026-${seq}`,
        poNumber: body.purchaseReturn.poNumber || '',
        supplierId: body.purchaseReturn.supplierId || '',
        supplierName: body.purchaseReturn.supplierName || '',
        location,
        itemsSummary: body.purchaseReturn.itemsSummary.trim(),
        refundAmountNGN: Math.max(
          0,
          Math.round(Number(body.purchaseReturn.refundAmountNGN) || 0)
        ),
        reason: body.purchaseReturn.reason?.trim() || 'Return adjustment',
        createdAt: timestamp,
      };
      store.purchaseReturns.unshift(rec);
      const persistedToDatabase = await tryPersistPurchaseReturnToMySql(
        tenantId,
        rec
      );
      recordAuditLog({
        actorEmail,
        actorRole,
        action: 'PURCHASE_RETURN_LOGGED',
        entityType: 'INVENTORY',
        entityId: rec.returnNumber,
        details: `[tenant:${tenantId}] Logged return ${rec.returnNumber} for ${rec.supplierName} (${rec.itemsSummary}).`,
      });
      return NextResponse.json(
        { tenantId, purchaseReturn: rec, persistedToDatabase },
        { status: 201 }
      );
    }

    if (kind === 'CREDIT_NOTE' && body.creditNote) {
      const rec: ApiSupplierCreditNoteRecord = {
        id: body.creditNote.id || `SCN-${seq}`,
        creditNoteNumber: body.creditNote.creditNoteNumber || `CN-2026-${seq}`,
        returnNumber: body.creditNote.returnNumber || '',
        supplierId: body.creditNote.supplierId || '',
        supplierName: body.creditNote.supplierName || '',
        amountNGN: Math.max(
          0,
          Math.round(Number(body.creditNote.amountNGN) || 0)
        ),
        status: body.creditNote.status || 'OPEN',
        createdAt: timestamp,
      };
      store.creditNotes.unshift(rec);
      const persistedToDatabase = await tryPersistCreditNoteToMySql(
        tenantId,
        rec
      );
      recordAuditLog({
        actorEmail,
        actorRole,
        action: 'SUPPLIER_CREDIT_NOTE_ISSUED',
        entityType: 'INVENTORY',
        entityId: rec.creditNoteNumber,
        details: `[tenant:${tenantId}] Issued credit note ${rec.creditNoteNumber} (NGN ${rec.amountNGN.toLocaleString()}) for ${rec.supplierName}.`,
      });
      return NextResponse.json(
        { tenantId, creditNote: rec, persistedToDatabase },
        { status: 201 }
      );
    }

    return NextResponse.json(
      { error: 'Unsupported purchase action or missing fields.' },
      { status: 400 }
    );
  } catch {
    return NextResponse.json(
      { error: 'Invalid purchase request payload.' },
      { status: 400 }
    );
  }
}