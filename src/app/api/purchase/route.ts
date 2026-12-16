import { NextRequest, NextResponse } from 'next/server';
import { createMySqlConnection } from '@/lib/db';
import { hasPermission } from '@/lib/rbac';
import { recordAuditLog } from '@/app/api/audit-logs/route';
import { InventoryItem, LocationName, StaffRole } from '@/types/booking';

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

let purchaseSeq = 1;
function nextPurchaseSeq(): number {
  purchaseSeq += 1;
  return purchaseSeq;
}

const suppliersStore: ApiSupplierRecord[] = [];
const purchaseOrdersStore: ApiPurchaseOrderRecord[] = [];
const purchaseInvoicesStore: ApiPurchaseInvoiceRecord[] = [];
const supplierPaymentsStore: ApiSupplierPaymentRecord[] = [];
const purchaseReturnsStore: ApiPurchaseReturnRecord[] = [];
const creditNotesStore: ApiSupplierCreditNoteRecord[] = [];

async function tryPersistSupplierToMySql(rec: ApiSupplierRecord): Promise<void> {
  try {
    const conn = await createMySqlConnection();
    if (!conn) return;
    try {
      await conn.execute(
        `INSERT INTO suppliers (
          id, code, name, contact_person, email, phone, location, category, payment_terms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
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
    } finally {
      await conn.end();
    }
  } catch {
    // Keep in-memory store fallback
  }
}

export async function GET() {
  return NextResponse.json(
    {
      suppliers: suppliersStore,
      purchaseOrders: purchaseOrdersStore,
      purchaseInvoices: purchaseInvoicesStore,
      supplierPayments: supplierPaymentsStore,
      purchaseReturns: purchaseReturnsStore,
      creditNotes: creditNotesStore,
    },
    { status: 200 }
  );
}

export async function POST(request: NextRequest) {
  try {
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
      actorEmail?: string;
      actorRole?: StaffRole;
    };

    const actorEmail = body.actorEmail?.trim() || 'staff@abmatos.com';
    const actorRole = body.actorRole;

    if (!hasPermission(actorRole, 'MANAGE_INVENTORY') || !actorRole) {
      recordAuditLog({
        actorEmail,
        actorRole: actorRole ?? 'SYSTEM',
        action: 'RBAC_DENIED_PURCHASE',
        entityType: 'INVENTORY',
        entityId: body.kind ?? 'PURCHASE',
        details: `Blocked purchase mutation (${body.kind ?? 'UNKNOWN'}) for role ${actorRole ?? 'NONE'}.`,
      });
      return NextResponse.json(
        {
          error:
            'Forbidden: Your role does not have MANAGE_INVENTORY permission.',
        },
        { status: 403 }
      );
    }

    const kind = body.kind;
    const seq = nextPurchaseSeq();
    const timestamp = '2026-12-14T11:36:00.000Z';

    if (kind === 'SUPPLIER' && body.supplier?.name) {
      const rec: ApiSupplierRecord = {
        id: body.supplier.id || `SUP-${seq}`,
        code: body.supplier.code || `ABM-SUP-${seq}`,
        name: body.supplier.name.trim(),
        contactPerson: body.supplier.contactPerson?.trim() || 'Procurement Desk',
        email: body.supplier.email?.trim() || 'supply@abmatos.com',
        phone: body.supplier.phone?.trim() || 'N/A',
        location: body.supplier.location || 'ALL',
        category: body.supplier.category?.trim() || 'General Supply',
        paymentTerms: body.supplier.paymentTerms?.trim() || 'Net 14',
        createdAt: timestamp,
      };
      suppliersStore.unshift(rec);
      await tryPersistSupplierToMySql(rec);
      recordAuditLog({
        actorEmail,
        actorRole,
        action: 'SUPPLIER_CREATED',
        entityType: 'INVENTORY',
        entityId: rec.code,
        details: `Registered supplier ${rec.name} (${rec.code}) for ${rec.location}.`,
      });
      return NextResponse.json({ supplier: rec }, { status: 201 });
    }

    if (kind === 'PURCHASE_ORDER' && body.purchaseOrder?.itemsSummary) {
      const rec: ApiPurchaseOrderRecord = {
        id: body.purchaseOrder.id || `PO-${seq}`,
        poNumber: body.purchaseOrder.poNumber || `PO-2026-${1000 + seq}`,
        supplierId: body.purchaseOrder.supplierId || '',
        supplierName: body.purchaseOrder.supplierName || '',
        location: body.purchaseOrder.location || 'Abuja',
        itemsSummary: body.purchaseOrder.itemsSummary.trim(),
        totalAmountNGN: Math.max(
          0,
          Math.round(Number(body.purchaseOrder.totalAmountNGN) || 0)
        ),
        status: body.purchaseOrder.status || 'ORDERED',
        createdAt: timestamp,
      };
      purchaseOrdersStore.unshift(rec);
      recordAuditLog({
        actorEmail,
        actorRole,
        action: 'PURCHASE_ORDER_CREATED',
        entityType: 'INVENTORY',
        entityId: rec.poNumber,
        details: `Created PO ${rec.poNumber} for ${rec.supplierName} (${rec.location}) — NGN ${rec.totalAmountNGN.toLocaleString()}.`,
      });
      return NextResponse.json({ purchaseOrder: rec }, { status: 201 });
    }

    if (kind === 'INVOICE' && body.invoice) {
      const items = Array.isArray(body.invoice.items) ? body.invoice.items : [];
      const amountNGN = items.reduce(
        (sum, it) => sum + Number(it.quantity || 0) * Number(it.unitPriceNGN || 0),
        0
      );
      const rec: ApiPurchaseInvoiceRecord = {
        id: body.invoice.id || `PINV-${seq}`,
        invoiceNumber: body.invoice.invoiceNumber || `INV-ABM-${4000 + seq}`,
        poNumber: body.invoice.poNumber || '',
        supplierId: body.invoice.supplierId || '',
        supplierName: body.invoice.supplierName || '',
        location: body.invoice.location || 'Abuja',
        items,
        amountNGN: Math.round(amountNGN),
        dueDate: body.invoice.dueDate || '2026-12-28',
        status: body.invoice.status || 'UNPAID',
        stockAddedAtSave: Boolean(body.invoice.stockAddedAtSave ?? true),
        billedAndDeducted: Boolean(body.invoice.billedAndDeducted ?? false),
        createdAt: timestamp,
      };
      purchaseInvoicesStore.unshift(rec);
      recordAuditLog({
        actorEmail,
        actorRole,
        action: 'PURCHASE_INVOICE_CREATED',
        entityType: 'INVENTORY',
        entityId: rec.invoiceNumber,
        details: `Created invoice ${rec.invoiceNumber} (${items.length} line item(s), NGN ${rec.amountNGN.toLocaleString()}) and added quantities to stock.`,
      });
      return NextResponse.json({ invoice: rec }, { status: 201 });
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
      supplierPaymentsStore.unshift(rec);
      recordAuditLog({
        actorEmail,
        actorRole,
        action: 'SUPPLIER_PAYMENT_RECORDED',
        entityType: 'INVENTORY',
        entityId: rec.paymentRef,
        details: `Recorded payment ${rec.paymentRef} (NGN ${rec.amountNGN.toLocaleString()}) via ${rec.method} for ${rec.invoiceNumber}.`,
      });
      return NextResponse.json({ payment: rec }, { status: 201 });
    }

    if (kind === 'RETURN' && body.purchaseReturn?.itemsSummary) {
      const rec: ApiPurchaseReturnRecord = {
        id: body.purchaseReturn.id || `PRET-${seq}`,
        returnNumber: body.purchaseReturn.returnNumber || `RET-2026-${seq}`,
        poNumber: body.purchaseReturn.poNumber || '',
        supplierId: body.purchaseReturn.supplierId || '',
        supplierName: body.purchaseReturn.supplierName || '',
        location: body.purchaseReturn.location || 'Abuja',
        itemsSummary: body.purchaseReturn.itemsSummary.trim(),
        refundAmountNGN: Math.max(
          0,
          Math.round(Number(body.purchaseReturn.refundAmountNGN) || 0)
        ),
        reason: body.purchaseReturn.reason?.trim() || 'Return adjustment',
        createdAt: timestamp,
      };
      purchaseReturnsStore.unshift(rec);
      recordAuditLog({
        actorEmail,
        actorRole,
        action: 'PURCHASE_RETURN_LOGGED',
        entityType: 'INVENTORY',
        entityId: rec.returnNumber,
        details: `Logged return ${rec.returnNumber} for ${rec.supplierName} (${rec.itemsSummary}).`,
      });
      return NextResponse.json({ purchaseReturn: rec }, { status: 201 });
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
      creditNotesStore.unshift(rec);
      recordAuditLog({
        actorEmail,
        actorRole,
        action: 'SUPPLIER_CREDIT_NOTE_ISSUED',
        entityType: 'INVENTORY',
        entityId: rec.creditNoteNumber,
        details: `Issued credit note ${rec.creditNoteNumber} (NGN ${rec.amountNGN.toLocaleString()}) for ${rec.supplierName}.`,
      });
      return NextResponse.json({ creditNote: rec }, { status: 201 });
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