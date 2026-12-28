import crypto from 'node:crypto';
import mysql, { type Pool, type PoolConnection } from 'mysql2/promise';

export interface DbConfig {
  host?: string;
  port?: number;
  socketPath?: string;
  database: string;
  user: string;
  password: string;
  ssl?: { rejectUnauthorized: boolean };
  enableCleartextPlugin?: boolean;
}

declare global {
  var __abmatoMySqlPool: Pool | undefined;
  var __abmatoMySqlPoolKey: string | undefined;
}

function parseBooleanEnv(value: string | undefined, fallback = false): boolean {
  if (!value) return fallback;
  const normalized = value.trim().toLowerCase();
  if (['true', '1', 'yes', 'on'].includes(normalized)) return true;
  if (['false', '0', 'no', 'off'].includes(normalized)) return false;
  return fallback;
}

export function getMySqlConfig(): DbConfig | null {
  const rawHost = process.env.DATABASE_HOST?.trim() || '';
  const rawSocket = process.env.DATABASE_SOCKET?.trim() || '';
  const database = process.env.DATABASE_NAME?.trim();
  const user = process.env.DATABASE_USER?.trim();

  const socketPath =
    rawSocket || (rawHost.startsWith('/cloudsql/') ? rawHost : undefined);

  if (!database || !user || (!socketPath && !rawHost)) {
    return null;
  }

  const password = process.env.DATABASE_PASSWORD ?? '';
  const enableCleartextPlugin = parseBooleanEnv(
    process.env.DATABASE_ALLOW_CLEARTEXT,
    false
  );

  if (socketPath) {
    return {
      socketPath,
      database,
      user,
      password,
      ...(enableCleartextPlugin ? { enableCleartextPlugin: true } : {}),
    };
  }

  const parsedPort = Number(process.env.DATABASE_PORT || 3306);
  const port = Number.isFinite(parsedPort) ? parsedPort : 3306;
  const useSsl = parseBooleanEnv(process.env.DATABASE_SSL, false);

  return {
    host: rawHost,
    port,
    database,
    user,
    password,
    ...(useSsl ? { ssl: { rejectUnauthorized: false } } : {}),
    ...(enableCleartextPlugin ? { enableCleartextPlugin: true } : {}),
  };
}

export function getMySqlPool(): Pool | null {
  const config = getMySqlConfig();
  if (!config) {
    return null;
  }

  const passwordDigest = crypto
    .createHash('sha256')
    .update(config.password, 'utf8')
    .digest('hex');

  const poolKey = JSON.stringify({
    host: config.host ?? null,
    port: config.port ?? null,
    socketPath: config.socketPath ?? null,
    database: config.database,
    user: config.user,
    passwordDigest,
    useSsl: Boolean(config.ssl),
    enableCleartextPlugin: Boolean(config.enableCleartextPlugin),
  });

  if (globalThis.__abmatoMySqlPool && globalThis.__abmatoMySqlPoolKey === poolKey) {
    return globalThis.__abmatoMySqlPool;
  }

  const previousPool = globalThis.__abmatoMySqlPool;
  if (previousPool) {
    void previousPool.end().catch(() => {});
  }

  const pool = mysql.createPool({
    ...(config.socketPath
      ? { socketPath: config.socketPath }
      : { host: config.host, port: config.port }),
    database: config.database,
    user: config.user,
    password: config.password,
    ssl: config.ssl,
    enableCleartextPlugin: config.enableCleartextPlugin,
    connectTimeout: 5000,
    waitForConnections: true,
    connectionLimit: 5,
    queueLimit: 0,
    enableKeepAlive: true,
    keepAliveInitialDelay: 10000,
  });

  const rawPool = (
    pool as unknown as {
      pool?: { on?: (event: string, fn: (err: unknown) => void) => void };
    }
  ).pool;
  rawPool?.on?.('error', (err) => {
    console.error('[db] MySQL pool error:', err);
  });

  globalThis.__abmatoMySqlPool = pool;
  globalThis.__abmatoMySqlPoolKey = poolKey;
  return pool;
}

export async function createMySqlConnection(): Promise<PoolConnection | null> {
  const pool = getMySqlPool();
  if (!pool) {
    return null;
  }

  const conn = await pool.getConnection();
  const originalEnd = conn.end.bind(conn);
  let released = false;

  // Keep existing `finally { await conn.end(); }` callers safe by releasing back to the pool.
  conn.end = (async () => {
    if (released) return;
    released = true;
    conn.release();
  }) as PoolConnection['end'];

  // Preserve direct close capability if ever needed for diagnostics.
  (
    conn as PoolConnection & { destroyConnection?: typeof originalEnd }
  ).destroyConnection = originalEnd;

  return conn;
}

export async function closeMySqlPool(): Promise<void> {
  if (!globalThis.__abmatoMySqlPool) return;
  const pool = globalThis.__abmatoMySqlPool;
  globalThis.__abmatoMySqlPool = undefined;
  globalThis.__abmatoMySqlPoolKey = undefined;
  await pool.end();
}