import { NextRequest, NextResponse } from 'next/server';
import {
  HospitalityServiceRequest,
  LocationName,
  MenuPaymentMode,
  ServiceDepartment,
  StaffRole,
} from '@/types/booking';
import { createMySqlConnection } from '@/lib/db';
import { hasPermission } from '@/lib/rbac';
import { recordAuditLog } from '@/app/api/audit-logs/route';
import { addServiceChargeToBooking } from '@/app/api/bookings/[reference]/route';

const VALID_LOCATIONS: LocationName[] = ['Abuja', 'Lagos', 'Ogbomoso'];
const VALID_DEPARTMENTS: ServiceDepartment[] = [
  'Room Service',
  'Bar',
  'Kitchen',
];

const serviceRequestsStore: HospitalityServiceRequest[] = [
  {
    requestId: 'SRV-2026-8401',
    location: 'Ogbomoso',
    roomOrApartment: 'Abmato Ogbomoso — Room 104',
    guestName: 'Adebayo Kunle',
    department: 'Kitchen',
    itemsSummary: '1x Abmato Smoky Jollof & Grilled Chicken Platter',
    estimatedTotalNGN: 12500,
    paymentMode: 'BILL_TO_ROOM',
    billedToGuestBill: true,
    notifiedDepartments: ['Kitchen', 'Frontdesk'],
    notes: 'Extra plantain please',
    status: 'PREPARING',
    createdAt: '2026-12-12T08:15:00.000Z',
  },
  {
    requestId: 'SRV-2026-8402',
    location: 'Abuja',
    roomOrApartment: 'Abmato Abuja — Lagos Apartment',
    guestName: 'Chidinma Okafor',
    department: 'Bar',
    itemsSummary: '1x Signature Abmato Classic Chapman Pitcher',
    estimatedTotalNGN: 7500,
    paymentMode: 'PAID_UPFRONT',
    billedToGuestBill: false,
    notifiedDepartments: ['Kitchen', 'Frontdesk'],
    status: 'RECEIVED',
    createdAt: '2026-12-12T08:30:00.000Z',
  },
];

async function notifyKitchenAndFrontdeskInMySql(params: {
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
}): Promise<void> {
  const payLabel =
    params.paymentMode === 'PAID_UPFRONT'
      ? `PAID DURING REQUEST${
          params.paymentReference ? ` (Ref: ${params.paymentReference})` : ''
        } — Do NOT add to guest bill`
      : params.estimatedTotalNGN > 0
      ? `ADDED TO GUEST BILL (NGN ${params.estimatedTotalNGN.toLocaleString()})`
      : 'COMPLIMENTARY';

  const alertBody = `[KITCHEN & FRONTDESK ALERT • ${params.requestId}] ${params.department} request for ${params.guestName} (${params.roomOrApartment}) at ${params.location}: ${params.itemsSummary}. Billing: ${payLabel}.`;

  try {
    const conn = await createMySqlConnection();
    if (!conn) return;
    try {
      await conn.execute(
        `INSERT INTO internal_messages (
          id, sender_email, sender_name, sender_role, recipient_email, location, subject, body
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          `ALERT-${params.requestId}`,
          'system@abmatos.com',
          'Guest Menu Dispatch (Kitchen & Frontdesk)',
          'SYSTEM',
          'ALL_STAFF',
          params.location,
          `Kitchen & Frontdesk Alert: ${params.department} — ${params.roomOrApartment}`,
          alertBody,
        ]
      );
    } finally {
      await conn.end();
    }
  } catch {
    // Keep non-blocking
  }
}

async function tryPersistNewServiceRequestToMySql(
  req: HospitalityServiceRequest
): Promise<boolean> {
  try {
    const conn = await createMySqlConnection();
    if (!conn) return false;

    try {
      await conn.execute(
        `INSERT INTO service_requests (
          request_id, location, room_or_apartment, booking_reference,
          guest_name, department, items_summary, estimated_total_ngn,
          payment_mode, billed_to_guest_bill, payment_reference, notes, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          req.requestId,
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
    } finally {
      await conn.end();
    }
  } catch {
    return false;
  }
}

async function tryUpdateServiceStatusInMySql(
  requestId: string,
  status: HospitalityServiceRequest['status']
): Promise<boolean> {
  try {
    const conn = await createMySqlConnection();
    if (!conn) return false;

    try {
      await conn.execute(
        `UPDATE service_requests SET status = ? WHERE request_id = ?`,
        [status, requestId]
      );
      return true;
    } finally {
      await conn.end();
    }
  } catch {
    return false;
  }
}

async function tryLoadServiceRequestsFromMySql(
  loc?: string,
  dept?: string
): Promise<HospitalityServiceRequest[] | null> {
  try {
    const conn = await createMySqlConnection();
    if (!conn) return null;

    try {
      const conditions: string[] = [];
      const params: string[] = [];

      if (loc && VALID_LOCATIONS.includes(loc as LocationName)) {
        conditions.push('location = ?');
        params.push(loc);
      }

      if (dept && VALID_DEPARTMENTS.includes(dept as ServiceDepartment)) {
        conditions.push('department = ?');
        params.push(dept);
      }

      const whereClause =
        conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

      const [rows] = await conn.execute(
        `SELECT request_id, location, room_or_apartment, booking_reference,
                guest_name, department, items_summary, estimated_total_ngn,
                payment_mode, billed_to_guest_bill, payment_reference,
                notes, status, created_at
         FROM service_requests
         ${whereClause}
         ORDER BY created_at DESC`,
        params
      );

      if (!Array.isArray(rows) || rows.length === 0) return null;

      return rows.map((rawRow) => {
        const row = rawRow as Record<string, unknown>;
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
          estimatedTotalNGN: Number(row.estimated_total_ngn),
          paymentMode,
          billedToGuestBill,
          paymentReference: row.payment_reference
            ? String(row.payment_reference)
            : undefined,
          notifiedDepartments: ['Kitchen', 'Frontdesk'],
          notes: row.notes ? String(row.notes) : undefined,
          status: String(row.status) as HospitalityServiceRequest['status'],
          createdAt:
            row.created_at instanceof Date
              ? row.created_at.toISOString()
              : String(row.created_at),
        };
      });
    } finally {
      await conn.end();
    }
  } catch {
    return null;
  }
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const loc = searchParams.get('location')?.trim();
  const dept = searchParams.get('department')?.trim();

  const dbRequests = await tryLoadServiceRequestsFromMySql(loc, dept);
  const filtered =
    dbRequests && dbRequests.length > 0
      ? dbRequests
      : serviceRequestsStore.filter((item) => {
          if (
            loc &&
            VALID_LOCATIONS.includes(loc as LocationName) &&
            item.location !== loc
          ) {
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
      count: filtered.length,
      requests: filtered,
    },
    { status: 200 }
  );
}

export async function POST(request: NextRequest) {
  try {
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

    const location = body.location;
    const department = body.department;

    if (!location || !VALID_LOCATIONS.includes(location)) {
      return NextResponse.json(
        { error: 'Location must be Abuja, Lagos, or Ogbomoso.' },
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

    const persistedToDatabase = await tryPersistNewServiceRequestToMySql(created);
    await notifyKitchenAndFrontdeskInMySql({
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

    serviceRequestsStore.unshift(created);

    recordAuditLog({
      actorEmail: guestName,
      actorRole: 'SYSTEM',
      action: 'SERVICE_REQUEST_CREATED',
      entityType: 'BOOKING',
      entityId: created.requestId,
      details: `${department} request at ${location} (${roomOrApartment}) for ${guestName}: ${itemsSummary} [NGN ${amountNGN}, ${
        paymentMode === 'PAID_UPFRONT'
          ? 'PAID_UPFRONT - Not added to bill'
          : 'BILL_TO_ROOM - Added to guest bill'
      }]. Notified Kitchen & Frontdesk.`,
    });

    return NextResponse.json(
      {
        message: `${department} request submitted and sent to Kitchen & Frontdesk.`,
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
    const body = (await request.json()) as {
      requestId?: string;
      status?: 'RECEIVED' | 'PREPARING' | 'DELIVERED';
      actorEmail?: string;
      actorRole?: StaffRole;
    };

    const actorEmail = body.actorEmail?.trim() || 'anonymous@abmatos.com';
    const actorRole = body.actorRole;

    if (!hasPermission(actorRole, 'MANAGE_SERVICE_REQUESTS') || !actorRole) {
      recordAuditLog({
        actorEmail,
        actorRole: actorRole ?? 'SYSTEM',
        action: 'RBAC_DENIED_SERVICE_DISPATCH',
        entityType: 'BOOKING',
        entityId: body.requestId?.trim() || 'SRV-TICKET',
        details: `Blocked service status update by role ${actorRole ?? 'NONE'}.`,
      });
      return NextResponse.json(
        {
          error:
            'Forbidden: Sign in with an authorized staff role to dispatch Room Service, Bar, or Kitchen orders.',
        },
        { status: 403 }
      );
    }

    const verifiedRole: StaffRole = actorRole;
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

    const idx = serviceRequestsStore.findIndex(
      (r) => r.requestId === requestId
    );
    if (idx < 0) {
      return NextResponse.json(
        { error: 'Service request not found.' },
        { status: 404 }
      );
    }

    const persistedToDatabase = await tryUpdateServiceStatusInMySql(
      requestId,
      status
    );
    serviceRequestsStore[idx] = {
      ...serviceRequestsStore[idx],
      status,
    };

    recordAuditLog({
      actorEmail,
      actorRole: verifiedRole,
      action: 'SERVICE_STATUS_UPDATED',
      entityType: 'BOOKING',
      entityId: requestId,
      details: `Updated ${serviceRequestsStore[idx].department} ticket ${requestId} (${serviceRequestsStore[idx].location}) to ${status}.`,
    });

    return NextResponse.json(
      {
        persistedToDatabase,
        request: serviceRequestsStore[idx],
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