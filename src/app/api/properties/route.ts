import type { RowDataPacket } from 'mysql2/promise';
import { NextRequest, NextResponse } from 'next/server';
import { ABMATO_LOCATIONS, ABMATO_PROPERTIES } from '@/data/properties';
import {
  LocationName,
  PropertyCategory,
  PropertyUnit,
  StaffRole,
} from '@/types/booking';
import { createMySqlConnection } from '@/lib/db';
import { hasPermission } from '@/lib/rbac';
import { recordAuditLog } from '@/app/api/audit-logs/route';
import {
  ADMIN_SESSION_COOKIE,
  verifyAdminSessionToken,
} from '@/lib/pms/adminAuth';
import {
  assertCanCreateUnit,
  loadTenantBranches,
  resolveTenantContext,
  TenantQuotaError,
  type TenantContext,
} from '@/lib/tenant-context';

const VALID_CATEGORIES: PropertyCategory[] = [
  'Hotel Suite',
  'Vacation Villa',
  'Penthouse Apartment',
  'Beachfront Residence',
];

const runtimeCatalogByTenant = new Map<string, PropertyUnit[]>([
  ['ten_abmato', [...ABMATO_PROPERTIES]],
]);

interface UpsertPropertyUnitBody {
  id?: string;
  location?: LocationName;
  apartmentName?: string;
  name?: string;
  unitCode?: string;
  category?: PropertyCategory;
  maxGuests?: number;
  bedrooms?: number;
  bathrooms?: number;
  sizeSqm?: number;
  bedType?: string;
  nightlyRateNGN?: number;
  cleaningFeeNGN?: number;
  description?: string;
}

interface ActiveBookingRangeRow extends RowDataPacket {
  unit_id: string;
  check_in: string | Date;
  check_out: string | Date;
  status: string;
}

interface ActiveHoldRow extends RowDataPacket {
  unit_id: string;
  stay_date: string | Date;
  state: string;
}

interface NormalizedTenantMeta {
  tenantId: string;
  slug: string;
  brandName: string;
  status: string;
  planCode: string;
  maxUnits: number;
}

function getTenantMeta(ctx: TenantContext | null): NormalizedTenantMeta {
  return {
    tenantId: ctx?.tenant?.id ?? 'ten_abmato',
    slug: ctx?.tenant?.slug ?? 'abmato',
    brandName: ctx?.tenant?.brandName ?? 'Abmato Vacation Home',
    status: ctx?.tenant?.status ?? 'ACTIVE',
    planCode: ctx?.subscription?.planCode ?? 'ENTERPRISE',
    maxUnits: ctx?.subscription?.maxUnits ?? 500,
  };
}

function getTenantCatalog(tenantId: string): PropertyUnit[] {
  const existing = runtimeCatalogByTenant.get(tenantId);
  if (existing) return existing;
  if (tenantId === 'ten_abmato') {
    const seed = [...ABMATO_PROPERTIES];
    runtimeCatalogByTenant.set(tenantId, seed);
    return seed;
  }
  const empty: PropertyUnit[] = [];
  runtimeCatalogByTenant.set(tenantId, empty);
  return empty;
}

async function resolveTenantOrResponse(request: NextRequest): Promise<
  | { ok: true; tenant: TenantContext | null; meta: NormalizedTenantMeta }
  | { ok: false; response: NextResponse }
> {
  let tenant: TenantContext | null = null;
  try {
    tenant = await resolveTenantContext(request);
  } catch (err) {
    console.error('[properties] resolveTenantContext fallback:', err);
  }

  const meta = getTenantMeta(tenant);
  if (meta.status === 'SUSPENDED' || meta.status === 'CANCELED') {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: `Tenant is ${meta.status.toLowerCase()}. Billing reactivation required.`,
          tenantId: meta.tenantId,
          planCode: meta.planCode,
        },
        { status: 403 }
      ),
    };
  }

  return { ok: true, tenant, meta };
}

async function loadActiveOccupancyByUnit(tenantId: string) {
  const occupancy = new Map<
    string,
    {
      blockedDateRanges: Array<{ checkIn: string; checkOut: string }>;
      activeBookingCount: number;
      isCurrentlyOccupied: boolean;
    }
  >();

  const ensureEntry = (unitId: string) => {
    const existing = occupancy.get(unitId);
    if (existing) return existing;
    const created = {
      blockedDateRanges: [] as Array<{ checkIn: string; checkOut: string }>,
      activeBookingCount: 0,
      isCurrentlyOccupied: false,
    };
    occupancy.set(unitId, created);
    return created;
  };

  const connection = await createMySqlConnection();
  if (!connection) return occupancy;

  try {
    const todayIso = new Date().toISOString().slice(0, 10);

    const [bookingRows] = await connection.query<ActiveBookingRangeRow[]>(
      `SELECT unit_id, check_in, check_out, status
       FROM bookings
       WHERE tenant_id = ?
         AND status IN ('CONFIRMED', 'CHECKED_IN')
         AND check_out >= CURDATE()`,
      [tenantId]
    );

    for (const row of bookingRows) {
      const unitId = String(row.unit_id);
      const checkIn = String(row.check_in).slice(0, 10);
      const checkOut = String(row.check_out).slice(0, 10);
      const entry = ensureEntry(unitId);
      entry.blockedDateRanges.push({ checkIn, checkOut });
      entry.activeBookingCount += 1;
      if (
        String(row.status) === 'CHECKED_IN' ||
        (checkIn <= todayIso && checkOut > todayIso)
      ) {
        entry.isCurrentlyOccupied = true;
      }
    }

    const [holdRows] = await connection.query<ActiveHoldRow[]>(
      `SELECT unit_id, stay_date, state
       FROM inventory_calendar
       WHERE tenant_id = ?
         AND stay_date >= CURDATE()
         AND (
           state = 'BOOKED'
           OR (state = 'HELD' AND expires_at IS NOT NULL AND expires_at > NOW())
         )`,
      [tenantId]
    );

    for (const row of holdRows) {
      const unitId = String(row.unit_id);
      const stayDate = String(row.stay_date).slice(0, 10);
      const nextDate = new Date(`${stayDate}T00:00:00Z`);
      nextDate.setUTCDate(nextDate.getUTCDate() + 1);
      const entry = ensureEntry(unitId);
      entry.blockedDateRanges.push({
        checkIn: stayDate,
        checkOut: nextDate.toISOString().slice(0, 10),
      });
    }
  } catch {
    // Ignore occupancy lookup errors so catalog remains available
  } finally {
    await connection.end();
  }

  return occupancy;
}

async function tryPersistUnitToMySql(
  unit: PropertyUnit,
  tenantId: string
): Promise<boolean> {
  try {
    const connection = await createMySqlConnection();
    if (!connection) return false;

    try {
      await connection.execute(
        `INSERT INTO property_units (
          id, tenant_id, property_id, apartment_name, unit_code, name, category, max_guests, bedrooms,
          bathrooms, size_sqm, bed_type, nightly_rate_ngn, cleaning_fee_ngn,
          service_fee_rate, rating, review_count, is_instant_book, hero_image, description
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          tenant_id = VALUES(tenant_id),
          apartment_name = VALUES(apartment_name),
          unit_code = VALUES(unit_code),
          name = VALUES(name),
          category = VALUES(category),
          nightly_rate_ngn = VALUES(nightly_rate_ngn),
          cleaning_fee_ngn = VALUES(cleaning_fee_ngn),
          description = VALUES(description)`,
        [
          unit.id,
          tenantId,
          unit.propertyId,
          unit.apartmentName ?? `${unit.location}`,
          unit.unitCode,
          unit.name,
          unit.category,
          unit.maxGuests,
          unit.bedrooms,
          unit.bathrooms,
          unit.sizeSqm,
          unit.bedType,
          unit.nightlyRateNGN,
          unit.cleaningFeeNGN,
          unit.serviceFeeRate,
          unit.rating,
          unit.reviewCount,
          unit.isInstantBook ? 1 : 0,
          unit.heroImage,
          unit.description,
        ]
      );
      return true;
    } finally {
      await connection.end();
    }
  } catch {
    return false;
  }
}

async function tryDeleteUnitFromMySql(
  id: string,
  tenantId: string
): Promise<boolean> {
  try {
    const connection = await createMySqlConnection();
    if (!connection) return false;

    try {
      await connection.execute(
        `DELETE FROM property_units WHERE id = ? AND tenant_id = ?`,
        [id, tenantId]
      );
      return true;
    } finally {
      await connection.end();
    }
  } catch {
    return false;
  }
}

async function tryLoadUnitsFromMySql(
  tenantId: string,
  locationParam?: string
): Promise<PropertyUnit[] | null> {
  try {
    const connection = await createMySqlConnection();
    if (!connection) return null;

    try {
      const [rows] = await connection.execute(
        `SELECT id, tenant_id, property_id, apartment_name, unit_code, name, category,
                max_guests, bedrooms, bathrooms, size_sqm, bed_type,
                nightly_rate_ngn, cleaning_fee_ngn, service_fee_rate,
                rating, review_count, is_instant_book, hero_image, description
         FROM property_units
         WHERE tenant_id = ?
         ORDER BY updated_at DESC`,
        [tenantId]
      );

      if (!Array.isArray(rows) || rows.length === 0) return null;

      const branches = await loadTenantBranches(tenantId, true);
      const mapped: PropertyUnit[] = rows.map((rawRow) => {
        const row = rawRow as Record<string, unknown>;
        const unitCode = String(row.unit_code);
        const apartmentName = row.apartment_name
          ? String(row.apartment_name)
          : '';
        const matchedBranch = branches.find(
          (b) =>
            apartmentName.toLowerCase().includes(b.name.toLowerCase()) ||
            unitCode.toUpperCase().includes(`-${b.code}-`)
        );
        const location = (matchedBranch?.name ?? 'Abuja') as LocationName;
        const heroImage = String(row.hero_image || '/img/room/room-1.jpg');
        const name = String(row.name);

        return {
          id: String(row.id),
          propertyId: String(row.property_id),
          location,
          apartmentName: apartmentName || location,
          name,
          unitCode,
          category: String(row.category) as PropertyCategory,
          city: matchedBranch?.cityLabel ?? location,
          country: 'Nigeria',
          maxGuests: Number(row.max_guests ?? 2),
          bedrooms: Number(row.bedrooms ?? 1),
          bathrooms: Number(row.bathrooms ?? 1),
          sizeSqm: Number(row.size_sqm ?? 55),
          bedType: String(row.bed_type || 'King Bed'),
          nightlyRateNGN: Number(row.nightly_rate_ngn),
          cleaningFeeNGN: Number(row.cleaning_fee_ngn ?? 0),
          serviceFeeRate: Number(row.service_fee_rate ?? 0),
          rating: Number(row.rating ?? 0),
          reviewCount: Number(row.review_count ?? 0),
          isInstantBook: Boolean(row.is_instant_book ?? 1),
          heroImage,
          gallery: [heroImage, '/img/room/room-details.jpg'],
          highlights: [`Location: ${location}`],
          amenities: [],
          description: row.description
            ? String(row.description)
            : `${name} in ${location}.`,
          blockedDateRanges: [],
        };
      });

      if (locationParam && locationParam.toLowerCase() !== 'all') {
        const target = locationParam.toLowerCase();
        return mapped.filter((u) => u.location.toLowerCase() === target);
      }

      return mapped;
    } finally {
      await connection.end();
    }
  } catch {
    return null;
  }
}

export async function GET(request: NextRequest) {
  try {
    const tenantCheck = await resolveTenantOrResponse(request);
    if (!tenantCheck.ok) return tenantCheck.response;
    const { tenant, meta } = tenantCheck;

    const { searchParams } = new URL(request.url);
    const locationParam = searchParams.get('location')?.trim();

    const branches =
      tenant?.branches && tenant.branches.length > 0
        ? tenant.branches
        : await loadTenantBranches(meta.tenantId, false);

    const tenantCatalog = getTenantCatalog(meta.tenantId);
    const dbUnits = await tryLoadUnitsFromMySql(meta.tenantId, locationParam);
    const baseUnits =
      dbUnits && dbUnits.length > 0
        ? dbUnits
        : locationParam && locationParam.toLowerCase() !== 'all'
        ? tenantCatalog.filter(
            (u) => u.location.toLowerCase() === locationParam.toLowerCase()
          )
        : tenantCatalog;

    const occupancyMap = await loadActiveOccupancyByUnit(meta.tenantId).catch(
      () => new Map()
    );

    const enrichedUnits = baseUnits.map((unit) => {
      const occ = occupancyMap.get(unit.id);
      return {
        ...unit,
        blockedDateRanges: [
          ...unit.blockedDateRanges,
          ...(occ?.blockedDateRanges ?? []),
        ],
        activeBookingCount: occ?.activeBookingCount ?? 0,
        isCurrentlyOccupied: occ?.isCurrentlyOccupied ?? false,
      };
    });

    return NextResponse.json(
      {
        tenant: {
          id: meta.tenantId,
          slug: meta.slug,
          brandName: meta.brandName,
          status: meta.status,
          planCode: meta.planCode,
          maxUnits: meta.maxUnits,
        },
        locations: branches.length > 0 ? branches : ABMATO_LOCATIONS,
        count: enrichedUnits.length,
        units: enrichedUnits,
      },
      { status: 200 }
    );
  } catch (err) {
    console.error('[properties] GET failed:', err);
    return NextResponse.json(
      { error: 'Unable to load tenant properties.' },
      { status: 500 }
    );
  }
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

    const tenantCheck = await resolveTenantOrResponse(request);
    if (!tenantCheck.ok) return tenantCheck.response;
    const { tenant, meta } = tenantCheck;

    if (!session.isPlatformOwner && session.tenantId !== meta.tenantId) {
      return NextResponse.json(
        { error: 'Forbidden: session does not belong to this tenant.' },
        { status: 403 }
      );
    }

    const body = (await request.json()) as UpsertPropertyUnitBody;
    const actorEmail = session.email;
    const verifiedRole = session.role as StaffRole;

    if (
      verifiedRole !== 'SUPER_ADMIN' &&
      !hasPermission(verifiedRole, 'MANAGE_PROPERTIES')
    ) {
      return NextResponse.json(
        { error: 'Forbidden: insufficient privileges to manage units.' },
        { status: 403 }
      );
    }

    const location = (body.location?.trim() || 'Abuja') as LocationName;
    const name = body.name?.trim() ?? '';
    const unitCode = body.unitCode?.trim().toUpperCase() ?? '';
    const nightlyRateNGN = Number(body.nightlyRateNGN ?? 0);

    if (!name || !unitCode || !Number.isFinite(nightlyRateNGN) || nightlyRateNGN <= 0) {
      return NextResponse.json(
        { error: 'Room/apartment name, unit code, and positive nightly rate are required.' },
        { status: 400 }
      );
    }

    const category: PropertyCategory =
      body.category && VALID_CATEGORIES.includes(body.category)
        ? body.category
        : 'Hotel Suite';

    const tenantCatalog = getTenantCatalog(meta.tenantId);
    const dbUnits = await tryLoadUnitsFromMySql(meta.tenantId);
    const existingUnit = (dbUnits && dbUnits.length > 0 ? dbUnits : tenantCatalog).find(
      (u) =>
        (body.id && u.id === body.id) ||
        (u.location === location && u.unitCode.toUpperCase() === unitCode)
    );

    if (existingUnit) {
      const updated: PropertyUnit = {
        ...existingUnit,
        location,
        name,
        unitCode,
        category,
        apartmentName: body.apartmentName?.trim() || existingUnit.apartmentName,
        nightlyRateNGN: Math.round(nightlyRateNGN),
        cleaningFeeNGN:
          body.cleaningFeeNGN !== undefined && Number(body.cleaningFeeNGN) >= 0
            ? Math.round(Number(body.cleaningFeeNGN))
            : existingUnit.cleaningFeeNGN,
        description: body.description?.trim() || existingUnit.description,
      };

      const persistedToDatabase = await tryPersistUnitToMySql(updated, meta.tenantId);
      const idx = tenantCatalog.findIndex((u) => u.id === existingUnit.id);
      if (idx >= 0) tenantCatalog[idx] = updated;
      else tenantCatalog.unshift(updated);

      recordAuditLog({
        tenantId: meta.tenantId,
        actorEmail,
        actorRole: verifiedRole,
        action: 'PROPERTY_UNIT_UPDATED',
        entityType: 'PROPERTY',
        entityId: updated.unitCode,
        details: `[tenant:${meta.tenantId}] Updated ${updated.name} (${updated.location}).`,
      });

      return NextResponse.json(
        { message: 'Room/apartment updated.', tenantId: meta.tenantId, persistedToDatabase, unit: updated },
        { status: 200 }
      );
    }

    if (tenant) {
      await assertCanCreateUnit(tenant);
    }

    const newUnit: PropertyUnit = {
      id: `${meta.tenantId}-${location.toLowerCase()}-${unitCode.toLowerCase()}-${Date.now()}`,
      propertyId: `${meta.tenantId}-loc-${location.toLowerCase()}`,
      location,
      apartmentName: body.apartmentName?.trim() || location,
      name,
      unitCode,
      category,
      city: location,
      country: 'Nigeria',
      maxGuests: body.maxGuests && Number(body.maxGuests) > 0 ? Number(body.maxGuests) : 2,
      bedrooms: body.bedrooms && Number(body.bedrooms) > 0 ? Number(body.bedrooms) : 1,
      bathrooms: body.bathrooms && Number(body.bathrooms) > 0 ? Number(body.bathrooms) : 1,
      sizeSqm: body.sizeSqm && Number(body.sizeSqm) > 0 ? Number(body.sizeSqm) : 55,
      bedType: body.bedType?.trim() || 'King Bed',
      nightlyRateNGN: Math.round(nightlyRateNGN),
      cleaningFeeNGN:
        body.cleaningFeeNGN !== undefined && Number(body.cleaningFeeNGN) >= 0
          ? Math.round(Number(body.cleaningFeeNGN))
          : 0,
      serviceFeeRate: 0,
      rating: 0,
      reviewCount: 0,
      isInstantBook: true,
      heroImage: '/img/room/room-1.jpg',
      gallery: ['/img/room/room-1.jpg'],
      highlights: [`Location: ${location}`],
      amenities: [],
      description: body.description?.trim() || `${name} in ${location}.`,
      blockedDateRanges: [],
    };

    const persistedToDatabase = await tryPersistUnitToMySql(newUnit, meta.tenantId);
    tenantCatalog.unshift(newUnit);

    recordAuditLog({
      tenantId: meta.tenantId,
      actorEmail,
      actorRole: verifiedRole,
      action: 'PROPERTY_UNIT_CREATED',
      entityType: 'PROPERTY',
      entityId: newUnit.unitCode,
      details: `[tenant:${meta.tenantId}] Added ${newUnit.name} (${newUnit.unitCode}) in ${newUnit.location}.`,
    });

    return NextResponse.json(
      { message: 'New room/apartment added.', tenantId: meta.tenantId, persistedToDatabase, unit: newUnit },
      { status: 201 }
    );
  } catch (err) {
    if (err instanceof TenantQuotaError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    }
    return NextResponse.json({ error: 'Invalid room/apartment payload.' }, { status: 400 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const token = request.cookies.get(ADMIN_SESSION_COOKIE)?.value;
    const session = await verifyAdminSessionToken(token);
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized: valid staff session required.' }, { status: 401 });
    }

    const tenantCheck = await resolveTenantOrResponse(request);
    if (!tenantCheck.ok) return tenantCheck.response;
    const { meta } = tenantCheck;

    if (!session.isPlatformOwner && session.tenantId !== meta.tenantId) {
      return NextResponse.json({ error: 'Forbidden: session does not belong to this tenant.' }, { status: 403 });
    }

    const { searchParams } = new URL(request.url);
    const targetId = searchParams.get('id')?.trim() || '';
    if (!targetId) {
      return NextResponse.json({ error: 'Room/unit id is required.' }, { status: 400 });
    }

    const tenantCatalog = getTenantCatalog(meta.tenantId);
    const idx = tenantCatalog.findIndex((u) => u.id === targetId);
    const removedUnit = idx >= 0 ? tenantCatalog[idx] : null;
    if (idx >= 0) tenantCatalog.splice(idx, 1);

    const deletedFromDb = await tryDeleteUnitFromMySql(targetId, meta.tenantId);

    recordAuditLog({
      tenantId: meta.tenantId,
      actorEmail: session.email,
      actorRole: session.role as StaffRole,
      action: 'PROPERTY_UNIT_DELETED',
      entityType: 'PROPERTY',
      entityId: removedUnit?.unitCode || targetId,
      details: `[tenant:${meta.tenantId}] Removed unit ${removedUnit?.name || targetId}.`,
    });

    return NextResponse.json({ message: 'Room/unit removed.', tenantId: meta.tenantId, deletedFromDb, id: targetId }, { status: 200 });
  } catch {
    return NextResponse.json({ error: 'Unable to remove room/unit.' }, { status: 400 });
  }
}