import type { RowDataPacket } from 'mysql2/promise';
import { NextRequest, NextResponse } from 'next/server';
import {
  HospitalityServiceRequest,
  LocationName,
  MenuPaymentMode,
  ServiceDepartment,
  StaffRole,
} from '@/types/booking';
import { createMySqlConnection, getMySqlPool } from '@/lib/db';
import { hasPermission } from '@/lib/rbac';
import { recordAuditLog } from '@/app/api/audit-logs/route';
import { addServiceChargeToBooking } from '@/app/api/bookings/[reference]/route';
import {
  ADMIN_SESSION_COOKIE,
  verifyAdminSessionToken,
} from '@/lib/pms/adminAuth';
import {
  isActiveTenantBranch,
  resolveTenantContext,
} from '@/lib/tenant-context';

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

const VALID_DEPARTMENTS: ServiceDepartment[] = [
  'Room Service',
  'Bar',
  'Kitchen',
];

const serviceRequestsByTenant = new Map<string, HospitalityServiceRequest[]>();

function getTenantServiceRequestsStore(
  tenantId: string
): HospitalityServiceRequest[] {
  const existing = serviceRequestsByTenant.get(tenantId);
  if (existing) return existing;
  const created: HospitalityServiceRequest[] = [];
  serviceRequestsByTenant.set(tenantId, created);
  return created;
}

function toIsoString(val: unknown): string {
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'string' && val.trim()) return val;
  return new Date().toISOString();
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

async function notifyKitchenAndFrontdeskInMySql(
  tenantId: string,
  params: {
    requestId: string;
    location: LocationName;
    roomOrApartment: string;
    guestName: string;
    department: ServiceDepartment;
    itemsSummary: string;
    estimatedTotalNGN: number;
    paymentMode: MenuPaymentMode;
    billedToGuestBill: boolean;
    paymentReference?: string;
  }
): Promise<void> {
  const payLabel =
    params.paymentMode === 'PAID_UPFRONT'
      ? `PAID DURING REQUEST${
          params.paymentReference ? ` (Ref: ${params.paymentReference})` : ''
        } — Do NOT add to guest bill`
      : params.estimatedTotalNGN > 0
      ? `ADDED TO GUEST BILL (NGN ${params.estimatedTotalNGN.toLocaleString()})`
      : 'COMPLIMENTARY';

  const alertBody = `[KITCHEN & FRONTDESK ALERT • ${params.requestId}] ${params.department} request for ${params.guestName} (${params.roomOrApartment}) at ${params.location}: ${params.itemsSummary}. Billing: ${payLabel}.`;

  await withDb(async (exec) => {
    try {
      await exec.execute(
        `INSERT INTO internal_messages (
          id, tenant_id, sender_email, sender_name, sender_role, recipient_email, location, subject, body
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          `ALERT-${params.requestId}`,
          tenantId,
          'system@abmatos.com',
          'Guest Menu Dispatch (Kitchen & Frontdesk)',
          'SYSTEM',
          'ALL_STAFF',
          params.location,
          `Kitchen & Frontdesk Alert: ${params.department} — ${params.roomOrApartment}`,
          alertBody,
        ]
      );
    } catch {
      // Keep non-blocking
    }
  });
}

async function tryPersistNewServiceRequestToMySql(
  tenantId: string,
  req: HospitalityServiceRequest
): Promise<boolean> {
  const res = await withDb(async (exec) => {
    try {
      await exec.execute(
        `INSERT INTO service_requests (
          request_id, tenant_id, location, room_or_apartment, booking_reference,
          guest_name, department, items_summary, estimated_total_ngn,
          payment_mode, billed_to_guest_bill, payment_reference, notes, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          req.requestId,
          tenantId,
          req.location,
          req.roomOrApartment,
          req.bookingReference ?? null,
          req.guestName,
          req.department,
          req.itemsSummary,
          req.estimatedTotalNGN,
          req.paymentMode ?? 'BILL_TO_ROOM',
          req.billedToGuestBill ? 1 : 0,
          req.paymentReference ?? null,
          req.notes ?? null,
          req.status,
        ]
      );
      return true;
    } catch {
      return false;
    }
  });
  return Boolean(res);
}

async function tryUpdateServiceStatusInMySql(
  tenantId: string,
  requestId: string,
  status: HospitalityServiceRequest['status']
): Promise<boolean> {
  const res = await withDb(async (exec) => {
    try {
      await exec.execute(
        `UPDATE service_requests
         SET status = ?
         WHERE tenant_id = ? AND request_id = ?`,
        [status, tenantId, requestId]
      );
      return true;
    } catch {
      return false;
    }
  });
  return Boolean(res);
}

async function tryLoadServiceRequestsFromMySql(
  tenantId: string,
  loc?: string,
  dept?: string
): Promise<HospitalityServiceRequest[] | null> {
  return withDb(async (exec) => {
    try {
      const conditions: string[] = ['tenant_id = ?'];
      const params: unknown[] = [tenantId];

      if (loc && loc.trim()) {
        conditions.push('LOWER(location) = LOWER(?)');
        params.push(loc.trim());
      }

      if (dept && VALID_DEPARTMENTS.includes(dept as ServiceDepartment)) {
        conditions.push('department = ?');
        params.push(dept);
      }

      const [rows] = await exec.query<RowDataPacket[]>(
        `SELECT request_id, location, room_or_apartment, booking_reference,
                guest_name, department, items_summary, estimated_total_ngn,
                payment_mode, billed_to_guest_bill, payment_reference,
                notes, status, created_at
         FROM service_requests
         WHERE ${conditions.join(' AND ')}
         ORDER BY created_at DESC`,
        params
      );

      if (!Array.isArray(rows)) return null;

      return rows.map((row) => {
        const paymentMode = (
          row.payment_mode ? String(row.payment_mode) : 'BILL_TO_ROOM'
        ) as MenuPaymentMode;
        const billedToGuestBill =
          row.billed_to_guest_bill !== undefined &&
          row.billed_to_guest_bill !== null
            ? Boolean(Number(row.billed_to_guest_bill))
            : paymentMode !== 'PAID_UPFRONT';

        return {
          requestId: String(row.request_id),
          location: String(row.location) as LocationName,
          roomOrApartment: String(row.room_or_apartment),
          bookingReference: row.booking_reference
            ? String(row.booking_reference)
            : undefined,
          guestName: String(row.guest_name),
          department: String(row.department) as ServiceDepartment,
          itemsSummary: String(row.items_summary),
          estimatedTotalNGN: Number(row.estimated_total_ngn ?? 0),
          paymentMode,
          billedToGuestBill,
          paymentReference: row.payment_reference
            ? String(row.payment_reference)
            : undefined,
          notifiedDepartments: ['Kitchen', 'Frontdesk'],
          notes: row.notes ? String(row.notes) : undefined,
          status: String(row.status) as HospitalityServiceRequest['status'],
          createdAt: toIsoString(row.created_at),
        };
      });
    } catch {
      return null;
    }
  });
}

export async function GET(request: NextRequest) {
  const ctx = await resolveTenantContext(request);
  const tenantId = ctx?.tenant.id ?? 'ten_abmato';

  const { searchParams } = new URL(request.url);
  const loc = searchParams.get('location')?.trim() || '';
  const dept = searchParams.get('department')?.trim() || '';

  const dbRequests = await tryLoadServiceRequestsFromMySql(
    tenantId,
    loc || undefined,
    dept || undefined
  );

  const store = getTenantServiceRequestsStore(tenantId);
  const filtered =
    dbRequests !== null
      ? dbRequests
      : store.filter((item) => {
          if (loc && item.location.toLowerCase() !== loc.toLowerCase()) {
            return false;
          }
          if (
            dept &&
            VALID_DEPARTMENTS.includes(dept as ServiceDepartment) &&
            item.department !== dept
          ) {
            return false;
          }
          return true;
        });

  return NextResponse.json(
    {
      tenantId,
      count: filtered.length,
      requests: filtered,
    },
    { status: 200 }
  );
}

export async function POST(request: NextRequest) {
  try {
    const ctx = await resolveTenantContext(request);
    const tenantId = ctx?.tenant.id ?? 'ten_abmato';

    const body = (await request.json()) as {
      location?: LocationName;
      roomOrApartment?: string;
      bookingReference?: string;
      guestName?: string;
      department?: ServiceDepartment;
      itemsSummary?: string;
      estimatedTotalNGN?: number;
      paymentMode?: MenuPaymentMode;
      paymentReference?: string;
      notes?: string;
    };

    const location = body.location?.trim() as LocationName | undefined;
    const department = body.department;

    if (!location || !(await isActiveTenantBranch(tenantId, location))) {
      return NextResponse.json(
        {
          error: `Location "${location ?? ''}" is not an active branch for ${tenantId}.`,
        },
        { status: 400 }
      );
    }

    if (!department || !VALID_DEPARTMENTS.includes(department)) {
      return NextResponse.json(
        { error: 'Department must be Room Service, Bar, or Kitchen.' },
        { status: 400 }
      );
    }

    const roomOrApartment = body.roomOrApartment?.trim() ?? '';
    const bookingReference = body.bookingReference?.trim().toUpperCase() || '';
    const guestName = body.guestName?.trim() ?? '';
    const itemsSummary = body.itemsSummary?.trim() ?? '';

    if (!roomOrApartment || !guestName || !itemsSummary) {
      return NextResponse.json(
        {
          error:
            'Room/Apartment, guest name, and selected items or request details are required.',
        },
        { status: 400 }
      );
    }

    const amountNGN = Math.max(
      0,
      Math.round(Number(body.estimatedTotalNGN ?? 0))
    );
    const paymentMode: MenuPaymentMode =
      body.paymentMode === 'PAID_UPFRONT' ? 'PAID_UPFRONT' : 'BILL_TO_ROOM';
    const billedToGuestBill = paymentMode === 'BILL_TO_ROOM' && amountNGN > 0;

    const created: HospitalityServiceRequest = {
      requestId: `SRV-2026-${Math.floor(1000 + Math.random() * 9000)}`,
      location,
      roomOrApartment,
      bookingReference: bookingReference || undefined,
      guestName,
      department,
      itemsSummary,
      estimatedTotalNGN: amountNGN,
      paymentMode,
      billedToGuestBill,
      paymentReference: body.paymentReference?.trim() || undefined,
      notifiedDepartments: ['Kitchen', 'Frontdesk'],
      notes: body.notes?.trim() || undefined,
      status: 'RECEIVED',
      createdAt: new Date().toISOString(),
    };

    if (billedToGuestBill && bookingReference) {
      await addServiceChargeToBooking(bookingReference, {
        requestId: created.requestId,
        department,
        itemsSummary,
        amountNGN,
        paymentMode: 'BILL_TO_ROOM',
        createdAt: created.createdAt,
      });
    }

    const persistedToDatabase = await tryPersistNewServiceRequestToMySql(
      tenantId,
      created
    );
    await notifyKitchenAndFrontdeskInMySql(tenantId, {
      requestId: created.requestId,
      location,
      roomOrApartment,
      guestName,
      department,
      itemsSummary,
      estimatedTotalNGN: amountNGN,
      paymentMode,
      billedToGuestBill,
      paymentReference: created.paymentReference,
    });

    const store = getTenantServiceRequestsStore(tenantId);
    store.unshift(created);

    recordAuditLog({
      actorEmail: guestName,
      actorRole: 'SYSTEM',
      action: 'SERVICE_REQUEST_CREATED',
      entityType: 'BOOKING',
      entityId: created.requestId,
      details: `[tenant:${tenantId}] ${department} request at ${location} (${roomOrApartment}) for ${guestName}: ${itemsSummary} [NGN ${amountNGN}, ${
        paymentMode === 'PAID_UPFRONT'
          ? 'PAID_UPFRONT - Not added to bill'
          : 'BILL_TO_ROOM - Added to guest bill'
      }]. Notified Kitchen & Frontdesk.`,
    });

    return NextResponse.json(
      {
        message: `${department} request submitted and sent to Kitchen & Frontdesk.`,
        tenantId,
        persistedToDatabase,
        notifiedDepartments: ['Kitchen', 'Frontdesk'],
        billedToGuestBill,
        request: created,
      },
      { status: 201 }
    );
  } catch {
    return NextResponse.json(
      { error: 'Invalid service request payload.' },
      { status: 400 }
    );
  }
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
      requestId?: string;
      status?: 'RECEIVED' | 'PREPARING' | 'DELIVERED';
    };

    const actorEmail = session.email;
    const verifiedRole = session.role as StaffRole;

    if (!hasPermission(verifiedRole, 'MANAGE_SERVICE_REQUESTS')) {
      recordAuditLog({
        actorEmail,
        actorRole: verifiedRole,
        action: 'RBAC_DENIED_SERVICE_DISPATCH',
        entityType: 'BOOKING',
        entityId: body.requestId?.trim() || 'SRV-TICKET',
        details: `Blocked service status update by role ${verifiedRole}.`,
      });
      return NextResponse.json(
        {
          error:
            'Forbidden: Sign in with an authorized staff role to dispatch Room Service, Bar, or Kitchen orders.',
        },
        { status: 403 }
      );
    }

    const ctx = await resolveTenantContext(request);
    const tenantId = ctx?.tenant.id ?? 'ten_abmato';

    const requestId = body.requestId?.trim() ?? '';
    const status = body.status;

    if (
      !requestId ||
      !status ||
      !['RECEIVED', 'PREPARING', 'DELIVERED'].includes(status)
    ) {
      return NextResponse.json(
        { error: 'Valid requestId and status are required.' },
        { status: 400 }
      );
    }

    const persistedToDatabase = await tryUpdateServiceStatusInMySql(
      tenantId,
      requestId,
      status
    );
    const store = getTenantServiceRequestsStore(tenantId);
    const idx = store.findIndex((r) => r.requestId === requestId);
    if (idx >= 0) {
      store[idx] = {
        ...store[idx],
        status,
      };
    } else if (!persistedToDatabase) {
      return NextResponse.json(
        { error: 'Service request not found.' },
        { status: 404 }
      );
    }

    const currentItem =
      idx >= 0
        ? store[idx]
        : (await tryLoadServiceRequestsFromMySql(tenantId))?.find(
            (r) => r.requestId === requestId
          );

    recordAuditLog({
      actorEmail,
      actorRole: verifiedRole,
      action: 'SERVICE_STATUS_UPDATED',
      entityType: 'BOOKING',
      entityId: requestId,
      details: `[tenant:${tenantId}] Updated ${currentItem?.department ?? 'SERVICE'} ticket ${requestId} (${
        currentItem?.location ?? 'ALL'
      }) to ${status}.`,
    });

    return NextResponse.json(
      {
        tenantId,
        persistedToDatabase,
        request: currentItem ?? { requestId, status },
      },
      { status: 200 }
    );
  } catch {
    return NextResponse.json(
      { error: 'Invalid status update payload.' },
      { status: 400 }
    );
  }
}