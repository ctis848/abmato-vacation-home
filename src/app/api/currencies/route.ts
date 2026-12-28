import type mysql from 'mysql2/promise';
import type { RowDataPacket } from 'mysql2/promise';
import { NextRequest, NextResponse } from 'next/server';
import { CurrencyCode, StaffRole } from '@/types/booking';
import { createMySqlConnection, getMySqlPool } from '@/lib/db';
import { hasPermission } from '@/lib/rbac';
import { recordAuditLog } from '@/app/api/audit-logs/route';
import {
  ADMIN_SESSION_COOKIE,
  verifyAdminSessionToken,
} from '@/lib/pms/adminAuth';
import { resolveTenantContext } from '@/lib/tenant-context';

export interface CurrencyRateConfig {
  NGN: number;
  USD: number;
  EUR: number;
  GBP: number;
  updatedAt: string;
}

const DEFAULT_RATES: CurrencyRateConfig = {
  NGN: 1,
  USD: 1 / 1600,
  EUR: 1 / 1730,
  GBP: 1 / 2020,
  updatedAt: '2026-12-11T00:00:00.000Z',
};

interface UpdateRatesBody {
  usdPerNgn?: number;
  eurPerNgn?: number;
  gbpPerNgn?: number;
  ngnPerUsd?: number;
  ngnPerEur?: number;
  ngnPerGbp?: number;
}

async function tryPersistRatesToMySql(
  tenantId: string,
  rates: CurrencyRateConfig
): Promise<boolean> {
  const pool = getMySqlPool();
  const runWith = async (exec: Pick<mysql.Pool, 'execute'>) => {
    const entries: Array<{
      code: CurrencyCode;
      rateFromNgn: number;
      ngnPerUnit: number;
    }> = [
      { code: 'NGN', rateFromNgn: 1, ngnPerUnit: 1 },
      {
        code: 'USD',
        rateFromNgn: rates.USD,
        ngnPerUnit: Number((1 / rates.USD).toFixed(2)),
      },
      {
        code: 'EUR',
        rateFromNgn: rates.EUR,
        ngnPerUnit: Number((1 / rates.EUR).toFixed(2)),
      },
      {
        code: 'GBP',
        rateFromNgn: rates.GBP,
        ngnPerUnit: Number((1 / rates.GBP).toFixed(2)),
      },
    ];

    for (const row of entries) {
      await exec.execute(
        `INSERT INTO currency_rates (tenant_id, currency_code, rate_from_ngn, ngn_per_unit)
         VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           rate_from_ngn = VALUES(rate_from_ngn),
           ngn_per_unit = VALUES(ngn_per_unit)`,
        [tenantId, row.code, row.rateFromNgn, row.ngnPerUnit]
      );
    }
  };

  try {
    if (pool) {
      await runWith(pool);
      return true;
    }
    const connection = await createMySqlConnection();
    if (!connection) return false;
    try {
      await runWith(connection);
      return true;
    } finally {
      await connection.end();
    }
  } catch (err) {
    console.error('[api/currencies] tryPersistRatesToMySql failed:', err);
    return false;
  }
}

async function tryLoadRatesFromMySql(
  tenantId: string
): Promise<CurrencyRateConfig | null> {
  const sql = `SELECT currency_code, rate_from_ngn, updated_at
               FROM currency_rates
               WHERE tenant_id = ?`;

  let rows: RowDataPacket[] | null = null;
  const pool = getMySqlPool();
  if (pool) {
    try {
      const [res] = await pool.query<RowDataPacket[]>(sql, [tenantId]);
      rows = res;
    } catch (err) {
      console.error('[api/currencies] pool query failed:', err);
      return null;
    }
  } else {
    const connection = await createMySqlConnection();
    if (!connection) return null;
    try {
      const [res] = await connection.execute<RowDataPacket[]>(sql, [tenantId]);
      rows = res;
    } catch (err) {
      console.error('[api/currencies] connection execute failed:', err);
      return null;
    } finally {
      await connection.end();
    }
  }

  if (!Array.isArray(rows) || rows.length === 0) {
    return null;
  }

  const next: CurrencyRateConfig = { ...DEFAULT_RATES };
  let latestUpdatedAt = DEFAULT_RATES.updatedAt;

  for (const rawRow of rows) {
    const code = String(rawRow.currency_code) as CurrencyCode;
    const rateVal = Number(rawRow.rate_from_ngn);
    if (
      ['NGN', 'USD', 'EUR', 'GBP'].includes(code) &&
      Number.isFinite(rateVal) &&
      rateVal > 0
    ) {
      next[code] = rateVal;
    }
    if (rawRow.updated_at) {
      const iso =
        rawRow.updated_at instanceof Date
          ? rawRow.updated_at.toISOString()
          : String(rawRow.updated_at);
      if (iso > latestUpdatedAt) {
        latestUpdatedAt = iso;
      }
    }
  }

  next.NGN = 1;
  next.updatedAt = latestUpdatedAt;
  return next;
}

export async function GET(request: NextRequest) {
  const ctx = await resolveTenantContext(request);
  const tenantId = ctx?.tenant.id ?? 'ten_abmato';

  const dbRates = await tryLoadRatesFromMySql(tenantId);
  const rates = dbRates ?? DEFAULT_RATES;

  return NextResponse.json(
    {
      tenantId,
      baseCurrency: 'NGN' as CurrencyCode,
      rates,
      persistedToDatabase: dbRates !== null,
    },
    { status: 200 }
  );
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

    const body = (await request.json()) as UpdateRatesBody;
    const actorEmail = session.email;
    const verifiedRole = session.role as StaffRole;

    if (!hasPermission(verifiedRole, 'MANAGE_FX_RATES')) {
      recordAuditLog({
        actorEmail,
        actorRole: verifiedRole,
        action: 'RBAC_DENIED_FX_RATES',
        entityType: 'PROPERTY',
        entityId: 'FX-RATES',
        details: `Blocked FX rate update attempt by role ${verifiedRole}.`,
      });
      return NextResponse.json(
        {
          error:
            'Forbidden: Only SUPER_ADMIN or ADMIN accounts can update exchange rates.',
        },
        { status: 403 }
      );
    }

    const ctx = await resolveTenantContext(request);
    const tenantId = ctx?.tenant.id ?? 'ten_abmato';

    const currentRates =
      (await tryLoadRatesFromMySql(tenantId)) ?? DEFAULT_RATES;

    const nextUsd =
      body.usdPerNgn && body.usdPerNgn > 0
        ? body.usdPerNgn
        : body.ngnPerUsd && body.ngnPerUsd > 0
        ? 1 / body.ngnPerUsd
        : currentRates.USD;

    const nextEur =
      body.eurPerNgn && body.eurPerNgn > 0
        ? body.eurPerNgn
        : body.ngnPerEur && body.ngnPerEur > 0
        ? 1 / body.ngnPerEur
        : currentRates.EUR;

    const nextGbp =
      body.gbpPerNgn && body.gbpPerNgn > 0
        ? body.gbpPerNgn
        : body.ngnPerGbp && body.ngnPerGbp > 0
        ? 1 / body.ngnPerGbp
        : currentRates.GBP;

    const updatedRates: CurrencyRateConfig = {
      NGN: 1,
      USD: nextUsd,
      EUR: nextEur,
      GBP: nextGbp,
      updatedAt: new Date().toISOString(),
    };

    const persistedToDatabase = await tryPersistRatesToMySql(
      tenantId,
      updatedRates
    );
    const persistedRates =
      (await tryLoadRatesFromMySql(tenantId)) ?? updatedRates;

    recordAuditLog({
      actorEmail,
      actorRole: verifiedRole,
      action: 'FX_RATES_UPDATED',
      entityType: 'PROPERTY',
      entityId: 'FX-RATES',
      details: `[tenant:${tenantId}] Updated FX rates: ₦${Math.round(1 / nextUsd).toLocaleString()}/USD, ₦${Math.round(1 / nextEur).toLocaleString()}/EUR, ₦${Math.round(1 / nextGbp).toLocaleString()}/GBP.`,
    });

    return NextResponse.json(
      {
        message: 'Exchange rates updated.',
        tenantId,
        persistedToDatabase,
        rates: persistedRates,
      },
      { status: 200 }
    );
  } catch {
    return NextResponse.json(
      { error: 'Invalid currency rate payload.' },
      { status: 400 }
    );
  }
}