import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import mysql from 'mysql2/promise';

export type OutboxEventStatus = 'PENDING' | 'PROCESSING' | 'SENT' | 'FAILED';

export interface OutboxEventRow extends RowDataPacket {
  id: number;
  event_type: string;
  aggregate_type: string;
  aggregate_id: string;
  payload_json: string | Record<string, unknown>;
  status: OutboxEventStatus;
  attempts: number;
  last_error: string | null;
  next_attempt_at: string | Date;
  created_at: string | Date;
}

export interface DispatchSummary {
  claimed: number;
  sent: number;
  failed: number;
  results: Array<{
    id: number;
    eventType: string;
    status: 'SENT' | 'FAILED';
    error?: string;
  }>;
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

function parsePayload(raw: string | Record<string, unknown>): Record<string, unknown> {
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown;
      return parsed && typeof parsed === 'object'
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  return raw && typeof raw === 'object' ? raw : {};
}

async function deliverWebhookIfConfigured(
  urlEnv: string | undefined,
  eventType: string,
  aggregateId: string,
  payload: Record<string, unknown>
): Promise<void> {
  const url = urlEnv?.trim();
  if (!url) {
    // Local-first mode: no external notifier configured yet
    console.info(`[outbox:${eventType}] aggregate=${aggregateId}`, payload);
    return;
  }

  const secret = process.env.OUTBOX_WEBHOOK_SECRET?.trim();
  const res = await fetch(url, {
    method: 'POST',
    signal: AbortSignal.timeout(10_000),
    headers: {
      'Content-Type': 'application/json',
      ...(secret ? { 'x-abmato-outbox-secret': secret } : {}),
    },
    body: JSON.stringify({
      eventType,
      aggregateId,
      payload,
      dispatchedAt: new Date().toISOString(),
    }),
  });

  if (!res.ok) {
    throw new Error(`Notifier endpoint responded with HTTP ${res.status}`);
  }
}

async function handleOutboxEvent(row: OutboxEventRow): Promise<void> {
  const payload = parsePayload(row.payload_json);

  switch (row.event_type) {
    case 'BOOKING_CREATED':
    case 'BOOKING_CONFIRMED':
    case 'BOOKING_CANCELLED':
    case 'BOOKING_COMPLETED':
      await deliverWebhookIfConfigured(
        process.env.OUTBOX_NOTIFICATION_WEBHOOK_URL,
        row.event_type,
        row.aggregate_id,
        payload
      );
      break;
    case 'PAYMENT_SETTLED':
      await deliverWebhookIfConfigured(
        process.env.OUTBOX_SETTLEMENT_WEBHOOK_URL ||
          process.env.OUTBOX_NOTIFICATION_WEBHOOK_URL,
        row.event_type,
        row.aggregate_id,
        payload
      );
      break;
    default:
      console.info(
        `[outbox:unhandled] id=${row.id} type=${row.event_type}`,
        payload
      );
  }
}

export async function dispatchOutboxBatch(options?: {
  limit?: number;
  maxAttempts?: number;
}): Promise<DispatchSummary> {
  const limit = Math.min(Math.max(options?.limit ?? 25, 1), 100);
  const maxAttempts = Math.max(options?.maxAttempts ?? 5, 1);

  const pool = getDbPool();
  if (!pool) {
    return { claimed: 0, sent: 0, failed: 0, results: [] };
  }

  const conn = await pool.getConnection();
  let claimedRows: OutboxEventRow[] = [];

  try {
    await conn.beginTransaction();

    const [rows] = await conn.query<OutboxEventRow[]>(
      `SELECT id, event_type, aggregate_type, aggregate_id, payload_json,
              status, attempts, last_error, next_attempt_at, created_at
       FROM outbox_events
       WHERE next_attempt_at <= NOW()
         AND attempts < ?
         AND (
           status = 'PENDING'
           OR (status = 'FAILED' AND attempts < ?)
         )
       ORDER BY id ASC
       LIMIT ?
       FOR UPDATE SKIP LOCKED`,
      [maxAttempts, maxAttempts, limit]
    );

    claimedRows = Array.isArray(rows) ? rows : [];
    if (claimedRows.length === 0) {
      await conn.commit();
      return { claimed: 0, sent: 0, failed: 0, results: [] };
    }

    const ids = claimedRows.map((r) => r.id);
    const placeholders = ids.map(() => '?').join(', ');
    await conn.execute<ResultSetHeader>(
      `UPDATE outbox_events
       SET status = 'PROCESSING', attempts = attempts + 1
       WHERE id IN (${placeholders})`,
      ids
    );

    await conn.commit();
  } catch (err) {
    try {
      await conn.rollback();
    } catch {
      // Ignore rollback error
    }
    throw err;
  } finally {
    conn.release();
  }

  const results: DispatchSummary['results'] = [];
  let sent = 0;
  let failed = 0;

  for (const row of claimedRows) {
    const nextAttemptNumber = Number(row.attempts) + 1;
    try {
      await handleOutboxEvent(row);
      await pool.execute<ResultSetHeader>(
        `UPDATE outbox_events
         SET status = 'SENT', last_error = NULL
         WHERE id = ?`,
        [row.id]
      );
      sent += 1;
      results.push({ id: row.id, eventType: row.event_type, status: 'SENT' });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unknown outbox delivery error';
      const backoffSeconds = Math.min(3600, 15 * 2 ** Math.min(nextAttemptNumber, 8));
      await pool.execute<ResultSetHeader>(
        `UPDATE outbox_events
         SET status = 'FAILED',
             last_error = ?,
             next_attempt_at = DATE_ADD(NOW(), INTERVAL ? SECOND)
         WHERE id = ?`,
        [message.slice(0, 2000), backoffSeconds, row.id]
      );
      failed += 1;
      results.push({
        id: row.id,
        eventType: row.event_type,
        status: 'FAILED',
        error: message,
      });
    }
  }

  return {
    claimed: claimedRows.length,
    sent,
    failed,
    results,
  };
}