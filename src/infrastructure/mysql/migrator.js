// Ejecutor de migraciones SQL versionadas. Cada archivo NNN_nombre.sql se aplica una sola vez
// y queda registrado en schema_migrations (idempotente: se puede correr en cada arranque).
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { env } from '../../config/env.js';
import { sslOptions } from './pool.js';

const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');

/**
 * @param {{ database?: string, logger?: { info: Function } }} [opts]
 * @returns {Promise<string[]>} migraciones aplicadas en esta ejecución
 */
export async function runMigrations({ database = env.MYSQL_DATABASE, logger = console } = {}) {
  const conn = await mysql.createConnection({
    host: env.MYSQL_HOST,
    port: env.MYSQL_PORT,
    user: env.MYSQL_USER,
    password: env.MYSQL_PASSWORD,
    database,
    multipleStatements: true,
    timezone: 'Z',
    ssl: sslOptions(),
  });
  try {
    await conn.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version VARCHAR(100) PRIMARY KEY,
      applied_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
    ) ENGINE=InnoDB`);
    const [rows] = await conn.query('SELECT version FROM schema_migrations');
    const applied = new Set(rows.map((r) => r.version));
    const files = (await readdir(MIGRATIONS_DIR)).filter((f) => /^\d+_.+\.sql$/.test(f)).sort();
    const done = [];
    for (const file of files) {
      if (applied.has(file)) continue;
      const sql = await readFile(path.join(MIGRATIONS_DIR, file), 'utf8');
      await conn.query(sql);
      await conn.query('INSERT INTO schema_migrations (version) VALUES (?)', [file]);
      logger.info({ migration: file, database }, 'Migración aplicada');
      done.push(file);
    }
    return done;
  } finally {
    await conn.end();
  }
}
