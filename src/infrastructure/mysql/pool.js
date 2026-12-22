// Pool de conexiones MySQL compartido por toda la aplicación + helper de transacciones.
import mysql from 'mysql2/promise';
import { env } from '../../config/env.js';

export const sslOptions = () => (env.MYSQL_SSL ? { rejectUnauthorized: env.MYSQL_SSL_REJECT_UNAUTHORIZED } : undefined);

/** Crea un pool (permite apuntar a otra base, p. ej. la de pruebas). */
export function createPool(overrides = {}) {
  return mysql.createPool({
    host: env.MYSQL_HOST,
    port: env.MYSQL_PORT,
    user: env.MYSQL_USER,
    password: env.MYSQL_PASSWORD,
    database: env.MYSQL_DATABASE,
    connectionLimit: env.MYSQL_POOL_SIZE,
    waitForConnections: true,
    timezone: 'Z',
    decimalNumbers: true,
    supportBigNumbers: true,
    bigNumberStrings: false,
    charset: 'utf8mb4',
    enableKeepAlive: true,
    ssl: sslOptions(),
    ...overrides,
  });
}

let pool;
/** Pool singleton de la aplicación. */
export function getPool() {
  if (!pool) pool = createPool();
  return pool;
}

export async function closePool() {
  if (pool) {
    await pool.end();
    pool = undefined;
  }
}

/**
 * Ejecuta `work` dentro de una transacción: COMMIT si termina bien, ROLLBACK si lanza.
 * @template T
 * @param {(conn: import('mysql2/promise').PoolConnection) => Promise<T>} work
 * @param {import('mysql2/promise').Pool} [db]
 * @returns {Promise<T>}
 */
export async function withTransaction(work, db = getPool()) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const result = await work(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}
