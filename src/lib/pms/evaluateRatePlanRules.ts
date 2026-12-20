import type { RowDataPacket } from 'mysql2/promise';
import mysql from 'mysql2/promise';

export interface StayRestrictionInput {
  unitId: string;
  propertyId?: string | null;
  checkIn: string; // YYYY-MM-DD
  checkOut: string; // YYYY-MM-DD
  nights: number;
  ratePlanCode?: string | null;
}

export interface StayRestrictionResult {
  allowed: boolean;
  reasons: string[];
  appliedRatePlan: string | null;
  minNights: number;
  closedToArrival: boolean;
  closedToDeparture: boolean;
}

interface RatePlanRow extends RowDataPacket {
  code: string;
  min_nights: number | null;
  max_nights: number | null;
  closed_to_arrival: number | boolean | null;
  closed_to_departure: number | boolean | null;
  is_active: number | boolean | null;
}

interface CalendarBlockRow extends RowDataPacket {
  stay_date: string | Date;
  state: string;
}

let dbPool: mysql.Pool | null = null;

function getDbPool(): mysql.Pool | null {
  const host = process.env.DATABASE_HOST;
  const user = process.env.DATABASE_USER;
  const password = process.env.DATABASE_PASSWORD;
  const database = process.env.DATABASE_NAME;
  if (!host || !user || !database) return null;

  if (!dbPool) {
    dbPool = mysql.createPool({
      host,
      port: Number(process.env.DATABASE_PORT || 3306),
      user,
      password,
      database,
      waitForConnections: true,
      connectionLimit: 5,
      ssl:
        process.env.DATABASE_SSL === 'true'
          ? { rejectUnauthorized: false }
          : undefined,
    });
  }
  return dbPool;
}

function enumerateStayDates(checkIn: string, checkOut: string): string[] {
  const dates: string[] = [];
  const start = new Date(`${checkIn}T00:00:00Z`);
  const end = new Date(`${checkOut}T00:00:00Z`);
  for (let d = new Date(start); d < end; d.setUTCDate(d.getUTCDate() + 1)) {
    dates.push(d.toISOString().slice(0, 10));
  }
  return dates;
}

export async function evaluateStayRestrictions(
  input: StayRestrictionInput
): Promise<StayRestrictionResult> {
  const reasons: string[] = [];
  let appliedRatePlan: string | null = input.ratePlanCode?.trim() || null;
  let minNights = 1;
  let closedToArrival = false;
  let closedToDeparture = false;

  const pool = getDbPool();
  if (!pool) {
    return {
      allowed: true,
      reasons,
      appliedRatePlan,
      minNights,
      closedToArrival,
      closedToDeparture,
    };
  }

  try {
    // 1. Check active rate_plans if table has matching rules
    const [plans] = await pool.query<RatePlanRow[]>(
      `SELECT code, min_nights, max_nights, closed_to_arrival, closed_to_departure, is_active
       FROM rate_plans
       WHERE (unit_id = ? OR (? IS NOT NULL AND property_id = ?))
         AND COALESCE(is_active, 1) = 1
         AND (? IS NULL OR code = ?)
       ORDER BY id ASC
       LIMIT 1`,
      [
        input.unitId,
        input.propertyId ?? null,
        input.propertyId ?? null,
        appliedRatePlan,
        appliedRatePlan,
      ]
    );

    if (plans.length > 0) {
      const plan = plans[0];
      appliedRatePlan = String(plan.code);
      minNights = Math.max(1, Number(plan.min_nights) || 1);
      const maxNights =
        plan.max_nights !== null && plan.max_nights !== undefined
          ? Number(plan.max_nights)
          : null;
      closedToArrival = Boolean(plan.closed_to_arrival);
      closedToDeparture = Boolean(plan.closed_to_departure);

      if (input.nights < minNights) {
        reasons.push(
          `Rate plan ${appliedRatePlan} requires at least ${minNights} night(s).`
        );
      }
      if (maxNights !== null && maxNights > 0 && input.nights > maxNights) {
        reasons.push(
          `Rate plan ${appliedRatePlan} allows at most ${maxNights} night(s).`
        );
      }
      if (closedToArrival) {
        reasons.push(
          `Check-in on ${input.checkIn} is closed to arrival (CTA) under ${appliedRatePlan}.`
        );
      }
      if (closedToDeparture) {
        reasons.push(
          `Check-out on ${input.checkOut} is closed to departure (CTD) under ${appliedRatePlan}.`
        );
      }
    }

    // 2. Check inventory_calendar for hard blocks / stop-sell
    const stayDates = enumerateStayDates(input.checkIn, input.checkOut);
    if (stayDates.length > 0) {
      const placeholders = stayDates.map(() => '?').join(', ');
      const [blocks] = await pool.query<CalendarBlockRow[]>(
        `SELECT stay_date, state
         FROM inventory_calendar
         WHERE unit_id = ?
           AND stay_date IN (${placeholders})
           AND state IN ('BLOCKED_MAINTENANCE', 'STOP_SELL')`,
        [input.unitId, ...stayDates]
      );

      for (const b of blocks) {
        const day = String(b.stay_date).slice(0, 10);
        reasons.push(`Unit is restricted on ${day} (${String(b.state)}).`);
      }
    }
  } catch (err) {
    console.error('[evaluateStayRestrictions] failed:', err);
  }

  return {
    allowed: reasons.length === 0,
    reasons,
    appliedRatePlan,
    minNights,
    closedToArrival,
    closedToDeparture,
  };
}