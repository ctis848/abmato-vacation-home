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

const VALID_LOCATIONS: LocationName[] = ['Abuja', 'Lagos', 'Ogbomoso'];
const VALID_CATEGORIES: PropertyCategory[] = [
  'Hotel Suite',
  'Vacation Villa',
  'Penthouse Apartment',
  'Beachfront Residence',
];

const runtimeCatalog: PropertyUnit[] = [...ABMATO_PROPERTIES];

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
  actorEmail?: string;
  actorRole?: StaffRole;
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

async function ensurePropertyUnitsTable(
  connection: Awaited<ReturnType<typeof createMySqlConnection>>
): Promise<void> {
  if (!connection) return;
  await connection.execute(`
    CREATE TABLE IF NOT EXISTS property_units (
      id VARCHAR(128) PRIMARY KEY,
      property_id VARCHAR(64) NOT NULL,
      apartment_name VARCHAR(160) NULL,
      unit_code VARCHAR(64) NOT NULL,
      name VARCHAR(160) NOT NULL,
      category VARCHAR(64) NOT NULL,
      max_guests INT NOT NULL DEFAULT 2,
      bedrooms INT NOT NULL DEFAULT 1,
      bathrooms INT NOT NULL DEFAULT 1,
      size_sqm INT NOT NULL DEFAULT 55,
      bed_type VARCHAR(64) NOT NULL DEFAULT 'King Bed',
      nightly_rate_ngn INT NOT NULL DEFAULT 0,
      cleaning_fee_ngn INT NOT NULL DEFAULT 0,
      service_fee_rate DECIMAL(5,4) NOT NULL DEFAULT 0.1000,
      rating DECIMAL(3,2) NOT NULL DEFAULT 4.90,
      review_count INT NOT NULL DEFAULT 0,
      is_instant_book TINYINT(1) NOT NULL DEFAULT 1,
      hero_image VARCHAR(255) NOT NULL DEFAULT '/img/room/room-1.jpg',
      description TEXT NULL,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )
  `);
}

async function loadActiveOccupancyByUnit(): Promise<
  Map<
    string,
    {
      blockedDateRanges: Array<{ checkIn: string; checkOut: string }>;
      activeBookingCount: number;
      isCurrentlyOccupied: boolean;
    }
  >
> {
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
      blockedDateRanges: [],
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
       WHERE status IN ('CONFIRMED', 'CHECKED_IN')
         AND check_out >= CURDATE()`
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
       WHERE stay_date >= CURDATE()
         AND (
           state = 'BOOKED'
           OR (state = 'HELD' AND expires_at IS NOT NULL AND expires_at > NOW())
         )`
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

async function tryPersistUnitToMySql(unit: PropertyUnit): Promise<boolean> {
  try {
    const connection = await createMySqlConnection();
    if (!connection) return false;

    try {
      await ensurePropertyUnitsTable(connection);
      await connection.execute(
        `INSERT INTO property_units (
          id, property_id, apartment_name, unit_code, name, category, max_guests, bedrooms,
          bathrooms, size_sqm, bed_type, nightly_rate_ngn, cleaning_fee_ngn,
          service_fee_rate, rating, review_count, is_instant_book, hero_image, description
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          apartment_name = VALUES(apartment_name),
          unit_code = VALUES(unit_code),
          name = VALUES(name),
          category = VALUES(category),
          nightly_rate_ngn = VALUES(nightly_rate_ngn),
          cleaning_fee_ngn = VALUES(cleaning_fee_ngn),
          description = VALUES(description)`,
        [
          unit.id,
          unit.propertyId,
          unit.apartmentName ?? `Abmato ${unit.location}`,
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

async function tryDeleteUnitFromMySql(id: string): Promise<boolean> {
  try {
    const connection = await createMySqlConnection();
    if (!connection) return false;

    try {
      await ensurePropertyUnitsTable(connection);
      await connection.execute(`DELETE FROM property_units WHERE id = ?`, [id]);
      return true;
    } finally {
      await connection.end();
    }
  } catch {
    return false;
  }
}

function inferLocationFromRow(
  row: Record<string, unknown>,
  unitCode: string
): LocationName {
  const upperCode = unitCode.toUpperCase();
  if (upperCode.includes('-ABJ-')) return 'Abuja';
  if (upperCode.includes('-LOS-')) return 'Lagos';
  if (upperCode.includes('-OGB-')) return 'Ogbomoso';

  const propId = String(row.property_id ?? '').toLowerCase();
  if (propId.includes('lagos')) return 'Lagos';
  if (propId.includes('ogbomoso')) return 'Ogbomoso';
  return 'Abuja';
}

async function tryLoadUnitsFromMySql(
  locationParam?: string
): Promise<PropertyUnit[] | null> {
  try {
    const connection = await createMySqlConnection();
    if (!connection) return null;

    try {
      await ensurePropertyUnitsTable(connection);
      const [rows] = await connection.execute(
        `SELECT id, property_id, apartment_name, unit_code, name, category,
                max_guests, bedrooms, bathrooms, size_sqm, bed_type,
                nightly_rate_ngn, cleaning_fee_ngn, service_fee_rate,
                rating, review_count, is_instant_book, hero_image, description
         FROM property_units
         ORDER BY updated_at DESC`
      );

      if (!Array.isArray(rows) || rows.length === 0) return null;

      const mapped: PropertyUnit[] = rows.map((rawRow) => {
        const row = rawRow as Record<string, unknown>;
        const unitCode = String(row.unit_code);
        const location = inferLocationFromRow(row, unitCode);
        const locSpec = ABMATO_LOCATIONS.find((l) => l.id === location);
        const heroImage = String(row.hero_image || '/img/room/room-1.jpg');
        const name = String(row.name);

        return {
          id: String(row.id),
          propertyId: String(row.property_id),
          location,
          apartmentName: row.apartment_name
            ? String(row.apartment_name)
            : `Abmato ${location}`,
          name,
          unitCode,
          category: String(row.category) as PropertyCategory,
          city: locSpec?.cityLabel ?? location,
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
            : `${name} in ${location} under Abmato Vacation Home.`,
          blockedDateRanges: [],
        };
      });

      if (
        locationParam &&
        VALID_LOCATIONS.includes(locationParam as LocationName)
      ) {
        return mapped.filter((u) => u.location === locationParam);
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
  const { searchParams } = new URL(request.url);
  const locationParam = searchParams.get('location')?.trim();

  const dbUnits = await tryLoadUnitsFromMySql(locationParam);
  const baseUnits =
    dbUnits && dbUnits.length > 0
      ? dbUnits
      : locationParam && VALID_LOCATIONS.includes(locationParam as LocationName)
      ? runtimeCatalog.filter((u) => u.location === locationParam)
      : runtimeCatalog;

  const occupancyMap = await loadActiveOccupancyByUnit();

  const enrichedUnits = baseUnits.map((unit) => {
    const occ = occupancyMap.get(unit.id);
    const mergedRanges = [
      ...unit.blockedDateRanges,
      ...(occ?.blockedDateRanges ?? []),
    ];
    return {
      ...unit,
      blockedDateRanges: mergedRanges,
      activeBookingCount: occ?.activeBookingCount ?? 0,
      isCurrentlyOccupied: occ?.isCurrentlyOccupied ?? false,
    };
  });

  return NextResponse.json(
    {
      locations: ABMATO_LOCATIONS,
      count: enrichedUnits.length,
      units: enrichedUnits,
    },
    { status: 200 }
  );
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as UpsertPropertyUnitBody;

    const actorEmail = body.actorEmail?.trim() || 'anonymous@abmatos.com';
    const actorRole = body.actorRole;

    if (!hasPermission(actorRole, 'MANAGE_PROPERTIES') || !actorRole) {
      recordAuditLog({
        actorEmail,
        actorRole: actorRole ?? 'SYSTEM',
        action: 'RBAC_DENIED_MANAGE_PROPERTIES',
        entityType: 'PROPERTY',
        entityId: body.unitCode?.trim().toUpperCase() || 'UNIT',
        details: `Blocked property/rate update attempt by role ${actorRole ?? 'NONE'}.`,
      });
      return NextResponse.json(
        {
          error:
            'Forbidden: Only SUPER_ADMIN or ADMIN accounts can add or update rooms/rates.',
        },
        { status: 403 }
      );
    }

    const verifiedRole: StaffRole = actorRole;
    const location = body.location;
    if (!location || !VALID_LOCATIONS.includes(location)) {
      return NextResponse.json(
        { error: 'Location must be Abuja, Lagos, or Ogbomoso.' },
        { status: 400 }
      );
    }

    const name = body.name?.trim() ?? '';
    const unitCode = body.unitCode?.trim().toUpperCase() ?? '';
    const nightlyRateNGN = Number(body.nightlyRateNGN ?? 0);

    if (
      !name ||
      !unitCode ||
      !Number.isFinite(nightlyRateNGN) ||
      nightlyRateNGN <= 0
    ) {
      return NextResponse.json(
        {
          error:
            'Room/apartment name, unit code, and positive NGN nightly rate are required.',
        },
        { status: 400 }
      );
    }

    const category: PropertyCategory =
      body.category && VALID_CATEGORIES.includes(body.category)
        ? body.category
        : 'Hotel Suite';

    const dbUnits = await tryLoadUnitsFromMySql();
    const existingUnit = (dbUnits && dbUnits.length > 0 ? dbUnits : runtimeCatalog).find(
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
        maxGuests:
          body.maxGuests && Number(body.maxGuests) > 0
            ? Number(body.maxGuests)
            : existingUnit.maxGuests,
        bedrooms:
          body.bedrooms && Number(body.bedrooms) > 0
            ? Number(body.bedrooms)
            : existingUnit.bedrooms,
        bathrooms:
          body.bathrooms && Number(body.bathrooms) > 0
            ? Number(body.bathrooms)
            : existingUnit.bathrooms,
        description: body.description?.trim() || existingUnit.description,
      };

      const persistedToDatabase = await tryPersistUnitToMySql(updated);
      const idx = runtimeCatalog.findIndex((u) => u.id === existingUnit.id);
      if (idx >= 0) runtimeCatalog[idx] = updated;
      else runtimeCatalog.unshift(updated);

      recordAuditLog({
        actorEmail,
        actorRole: verifiedRole,
        action: 'PROPERTY_UNIT_UPDATED',
        entityType: 'PROPERTY',
        entityId: updated.unitCode,
        details: `Updated ${updated.name} (${updated.location}) nightly rate to NGN ${updated.nightlyRateNGN.toLocaleString()}.`,
      });

      return NextResponse.json(
        {
          message: 'Room/apartment updated.',
          persistedToDatabase,
          unit: updated,
        },
        { status: 200 }
      );
    }

    const locSpec = ABMATO_LOCATIONS.find((l) => l.id === location);
    const newUnit: PropertyUnit = {
      id: `abmato-${location.toLowerCase()}-${unitCode.toLowerCase()}-${Date.now()}`,
      propertyId: `abmato-loc-${location.toLowerCase()}`,
      location,
      apartmentName: body.apartmentName?.trim() || `Abmato ${location}`,
      name,
      unitCode,
      category,
      city: locSpec?.cityLabel ?? location,
      country: 'Nigeria',
      maxGuests:
        body.maxGuests && Number(body.maxGuests) > 0
          ? Number(body.maxGuests)
          : 2,
      bedrooms:
        body.bedrooms && Number(body.bedrooms) > 0
          ? Number(body.bedrooms)
          : 1,
      bathrooms:
        body.bathrooms && Number(body.bathrooms) > 0
          ? Number(body.bathrooms)
          : 1,
      sizeSqm:
        body.sizeSqm && Number(body.sizeSqm) > 0 ? Number(body.sizeSqm) : 55,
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
      description:
        body.description?.trim() ||
        `${name} in ${location} under Abmato Vacation Home.`,
      blockedDateRanges: [],
    };

    const persistedToDatabase = await tryPersistUnitToMySql(newUnit);
    runtimeCatalog.unshift(newUnit);

    recordAuditLog({
      actorEmail,
      actorRole: verifiedRole,
      action: 'PROPERTY_UNIT_CREATED',
      entityType: 'PROPERTY',
      entityId: newUnit.unitCode,
      details: `Added ${newUnit.name} (${newUnit.unitCode}) in ${newUnit.location} at NGN ${newUnit.nightlyRateNGN.toLocaleString()}/night.`,
    });

    return NextResponse.json(
      {
        message: 'New room/apartment added.',
        persistedToDatabase,
        unit: newUnit,
      },
      { status: 201 }
    );
  } catch {
    return NextResponse.json(
      { error: 'Invalid room/apartment payload.' },
      { status: 400 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const idParam = searchParams.get('id')?.trim() || '';

    let body: {
      id?: string;
      unitCode?: string;
      location?: LocationName;
      actorEmail?: string;
      actorRole?: StaffRole;
    } = {};

    try {
      body = (await request.json()) as typeof body;
    } catch {
      // Query param may be provided without a JSON body
    }

    const targetId = idParam || body.id?.trim() || '';
    const actorEmail =
      searchParams.get('actorEmail')?.trim() ||
      body.actorEmail?.trim() ||
      'anonymous@abmatos.com';
    const actorRole =
      (searchParams.get('actorRole') as StaffRole | undefined) || body.actorRole;

    if (!hasPermission(actorRole, 'MANAGE_PROPERTIES') || !actorRole) {
      return NextResponse.json(
        {
          error:
            'Forbidden: Only SUPER_ADMIN or ADMIN accounts can remove rooms/units.',
        },
        { status: 403 }
      );
    }

    if (!targetId) {
      return NextResponse.json(
        { error: 'Room/unit id is required.' },
        { status: 400 }
      );
    }

    const idx = runtimeCatalog.findIndex((u) => u.id === targetId);
    const removedUnit = idx >= 0 ? runtimeCatalog[idx] : null;
    if (idx >= 0) {
      runtimeCatalog.splice(idx, 1);
    }

    const deletedFromDb = await tryDeleteUnitFromMySql(targetId);

    recordAuditLog({
      actorEmail,
      actorRole,
      action: 'PROPERTY_UNIT_DELETED',
      entityType: 'PROPERTY',
      entityId: removedUnit?.unitCode || targetId,
      details: `Removed unit ${removedUnit?.name || targetId} (${
        removedUnit?.location || body.location || 'Catalog'
      }).`,
    });

    return NextResponse.json(
      {
        message: 'Room/unit removed.',
        deletedFromDb,
        id: targetId,
      },
      { status: 200 }
    );
  } catch {
    return NextResponse.json(
      { error: 'Unable to remove room/unit.' },
      { status: 400 }
    );
  }
}