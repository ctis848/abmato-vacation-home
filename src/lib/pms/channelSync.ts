import crypto from 'node:crypto';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import mysql from 'mysql2/promise';

export type ChannelName = 'AIRBNB' | 'BOOKING_COM' | 'DIRECT_LOCAL';

export interface AvailabilityPushItem {
  unitId: string;
  stayDate: string; // YYYY-MM-DD
  available: boolean;
  rateNGN?: number;
  minNights?: number;
  closedToArrival?: boolean;
  closedToDeparture?: boolean;
}

export interface ChannelSyncResult {
  channel: ChannelName;
  mode: 'DRY_RUN' | 'LIVE';
  pushedCount: number;
  conflicts: Array<{
    unitId: string;
    stayDate: string;
    reason: string;
  }>;
  syncRunId: string;
}

export interface ChannelSyncProvider {
  readonly channel: ChannelName;
  pushAvailability(items: AvailabilityPushItem[]): Promise<ChannelSyncResult>;
}

class LocalStubChannelProvider implements ChannelSyncProvider {
  readonly channel: ChannelName;

  constructor(channel: ChannelName) {
    this.channel = channel;
  }

  async pushAvailability(
    items: AvailabilityPushItem[]
  ): Promise<ChannelSyncResult> {
    return {
      channel: this.channel,
      mode: 'DRY_RUN',
      pushedCount: items.length,
      conflicts: [],
      syncRunId: `SYNC-${this.channel}-${crypto.randomUUID().slice(0, 8)}`,
    };
  }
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

function getChannelProvider(channel: ChannelName): ChannelSyncProvider {
  // Wire real OAuth/XML/REST adapters here once sandbox credentials are ready.
  switch (channel) {
    case 'AIRBNB':
    case 'BOOKING_COM':
    case 'DIRECT_LOCAL':
    default:
      return new LocalStubChannelProvider(channel);
  }
}

export async function runChannelAvailabilitySync(params: {
  channel: ChannelName;
  unitId?: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
}): Promise<ChannelSyncResult> {
  const pool = getDbPool();
  const items: AvailabilityPushItem[] = [];

  if (pool) {
    const queryParams: Array<string> = [params.startDate, params.endDate];
    const unitFilter = params.unitId ? 'AND unit_id = ?' : '';
    if (params.unitId) queryParams.push(params.unitId);

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT unit_id, stay_date, state
       FROM inventory_calendar
       WHERE stay_date >= ? AND stay_date < ? ${unitFilter}
       ORDER BY stay_date ASC`,
      queryParams
    );

    for (const r of rows) {
      const state = String(r.state);
      items.push({
        unitId: String(r.unit_id),
        stayDate: String(r.stay_date).slice(0, 10),
        available: state === 'AVAILABLE',
        closedToArrival: state === 'STOP_SELL' || state === 'BLOCKED_MAINTENANCE',
        closedToDeparture: state === 'STOP_SELL' || state === 'BLOCKED_MAINTENANCE',
      });
    }
  }

  const provider = getChannelProvider(params.channel);
  const result = await provider.pushAvailability(items);

  if (pool) {
    await pool.execute<ResultSetHeader>(
      `INSERT INTO outbox_events (event_type, aggregate_type, aggregate_id, payload_json)
       VALUES ('CHANNEL_SYNC_COMPLETED', 'CHANNEL', ?, CAST(? AS JSON))`,
      [
        params.channel,
        JSON.stringify({
          syncRunId: result.syncRunId,
          mode: result.mode,
          unitId: params.unitId ?? 'ALL',
          startDate: params.startDate,
          endDate: params.endDate,
          pushedCount: result.pushedCount,
          conflictCount: result.conflicts.length,
        }),
      ]
    );
  }

  return result;
}