export interface DbConfig {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
}

export function getMySqlConfig(): DbConfig | null {
  const host = process.env.DATABASE_HOST?.trim();
  const database = process.env.DATABASE_NAME?.trim();
  const user = process.env.DATABASE_USER?.trim();

  if (!host || !database || !user) {
    return null;
  }

  return {
    host,
    port: Number(process.env.DATABASE_PORT || 3306),
    database,
    user,
    password: process.env.DATABASE_PASSWORD ?? '',
  };
}

export async function createMySqlConnection() {
  const config = getMySqlConfig();
  if (!config) {
    return null;
  }

  const mysqlModule = await Function(
    'name',
    'return import(name);'
  )('mysql2/promise');

  return mysqlModule.createConnection({
    host: config.host,
    port: config.port,
    database: config.database,
    user: config.user,
    password: config.password,
  });
}