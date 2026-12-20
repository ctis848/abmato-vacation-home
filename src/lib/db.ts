import mysql, { type Pool, type PoolConnection } from 'mysql2/promise';

export interface DbConfig {
  host: string;
  port: number;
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

export function getMySqlConfig(): DbConfig | null {
  const host = process.env.DATABASE_HOST?.trim();
  const database = process.env.DATABASE_NAME?.trim();
  const user = process.env.DATABASE_USER?.trim();

  if (!host || !database || !user) {
    return null;
  }

  const parsedPort = Number(process.env.DATABASE_PORT || 3306);
  const useSsl = process.env.DATABASE_SSL?.trim().toLowerCase() === 'true';

  return {
    host,
    port: Number.isFinite(parsedPort) ? parsedPort : 3306,
    database,
    user,
    password: process.env.DATABASE_PASSWORD ?? '',
    ...(useSsl
      ? { ssl: { rejectUnauthorized: false }, enableCleartextPlugin: true }
      : {}),
  };
}

export function getMySqlPool(): Pool | null {
  const config = getMySqlConfig();
  if (!config) {
    return null;
  }

  const poolKey = JSON.stringify({
    host: config.host,
    port: config.port,
    database: config.database,
    user: config.user,
    useSsl: Boolean(config.ssl),
    enableCleartextPlugin: Boolean(config.enableCleartextPlugin),
  });

  if (globalThis.__abmatoMySqlPool && globalThis.__abmatoMySqlPoolKey === poolKey) {
    return globalThis.__abmatoMySqlPool;
  }

  const pool = mysql.createPool({
    host: config.host,
    port: config.port,
    database: config.database,
    user: config.user,
    password: config.password,
    ssl: config.ssl,
    enableCleartextPlugin: config.enableCleartextPlugin,
    connectTimeout: 10000,
    waitForConnections: true,
    connectionLimit: 5,
    queueLimit: 0,
    enableKeepAlive: true,
    keepAliveInitialDelay: 10000,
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
  (conn as PoolConnection & { destroyConnection?: typeof originalEnd }).destroyConnection =
    originalEnd;

  return conn;
}

export async function closeMySqlPool(): Promise<void> {
  if (!globalThis.__abmatoMySqlPool) return;
  const pool = globalThis.__abmatoMySqlPool;
  globalThis.__abmatoMySqlPool = undefined;
  globalThis.__abmatoMySqlPoolKey = undefined;
  await pool.end();
}