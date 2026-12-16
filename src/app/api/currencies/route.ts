import { NextRequest, NextResponse } from 'next/server';
import { CurrencyCode, StaffRole } from '@/types/booking';
import { createMySqlConnection } from '@/lib/db';
import { hasPermission } from '@/lib/rbac';
import { recordAuditLog } from '@/app/api/audit-logs/route';

export interface CurrencyRateConfig {
  NGN: number;
  USD: number;
  EUR: number;
  GBP: number;
  updatedAt: string;
}

// Default rates relative to 1 NGN (NGN is base currency = 1)
let currentRates: CurrencyRateConfig = {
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
  actorEmail?: string;
  actorRole?: StaffRole;
}

async function tryPersistRatesToMySql(
  rates: CurrencyRateConfig
): Promise<boolean> {
  try {
    const connection = await createMySqlConnection();
    if (!connection) {
      return false;
    }

    try {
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
        await connection.execute(
          `INSERT INTO currency_rates (currency_code, rate_from_ngn, ngn_per_unit)
           VALUES (?, ?, ?)
           ON DUPLICATE KEY UPDATE
             rate_from_ngn = VALUES(rate_from_ngn),
             ngn_per_unit = VALUES(ngn_per_unit)`,
          [row.code, row.rateFromNgn, row.ngnPerUnit]
        );
      }
      return true;
    } finally {
      await connection.end();
    }
  } catch {
    return false;
  }
}

async function tryLoadRatesFromMySql(): Promise<CurrencyRateConfig | null> {
  try {
    const connection = await createMySqlConnection();
    if (!connection) {
      return null;
    }

    try {
      const [rows] = await connection.execute(
        `SELECT currency_code, rate_from_ngn, updated_at
         FROM currency_rates`
      );

      if (!Array.isArray(rows) || rows.length === 0) {
        return null;
      }

      const next: CurrencyRateConfig = { ...currentRates };
      let latestUpdatedAt = currentRates.updatedAt;

      for (const rawRow of rows) {
        const row = rawRow as Record<string, unknown>;
        const code = String(row.currency_code) as CurrencyCode;
        const rateVal = Number(row.rate_from_ngn);
        if (
          ['NGN', 'USD', 'EUR', 'GBP'].includes(code) &&
          Number.isFinite(rateVal) &&
          rateVal > 0
        ) {
          next[code] = rateVal;
        }
        if (row.updated_at) {
          const iso =
            row.updated_at instanceof Date
              ? row.updated_at.toISOString()
              : String(row.updated_at);
          if (iso > latestUpdatedAt) {
            latestUpdatedAt = iso;
          }
        }
      }

      next.NGN = 1;
      next.updatedAt = latestUpdatedAt;
      return next;
    } finally {
      await connection.end();
    }
  } catch {
    return null;
  }
}

export async function GET() {
  const dbRates = await tryLoadRatesFromMySql();
  const rates = dbRates ?? currentRates;

  return NextResponse.json(
    {
      baseCurrency: 'NGN' as CurrencyCode,
      rates,
    },
    { status: 200 }
  );
}

export async function PATCH(request: NextRequest) {
  try {
    const body = (await request.json()) as UpdateRatesBody;

    const actorEmail = body.actorEmail?.trim() || 'anonymous@abmatos.com';
    const actorRole = body.actorRole;

    if (!hasPermission(actorRole, 'MANAGE_FX_RATES') || !actorRole) {
      recordAuditLog({
        actorEmail,
        actorRole: actorRole ?? 'SYSTEM',
        action: 'RBAC_DENIED_FX_RATES',
        entityType: 'PROPERTY',
        entityId: 'FX-RATES',
        details: `Blocked FX rate update attempt by role ${actorRole ?? 'NONE'}.`,
      });
      return NextResponse.json(
        {
          error:
            'Forbidden: Only SUPER_ADMIN or ADMIN accounts can update exchange rates.',
        },
        { status: 403 }
      );
    }

    const verifiedRole: StaffRole = actorRole;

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

    currentRates = {
      NGN: 1,
      USD: nextUsd,
      EUR: nextEur,
      GBP: nextGbp,
      updatedAt: new Date().toISOString(),
    };

    const persistedToDatabase = await tryPersistRatesToMySql(currentRates);

    recordAuditLog({
      actorEmail,
      actorRole: verifiedRole,
      action: 'FX_RATES_UPDATED',
      entityType: 'PROPERTY',
      entityId: 'FX-RATES',
      details: `Updated FX rates: ₦${Math.round(1 / nextUsd).toLocaleString()}/USD, ₦${Math.round(1 / nextEur).toLocaleString()}/EUR, ₦${Math.round(1 / nextGbp).toLocaleString()}/GBP.`,
    });

    return NextResponse.json(
      {
        message: 'Exchange rates updated.',
        persistedToDatabase,
        rates: currentRates,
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