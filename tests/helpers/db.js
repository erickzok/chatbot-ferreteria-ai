// Utilidades para pruebas de integración contra la base aislada ferreteria_test.
import { runMigrations } from '../../src/infrastructure/mysql/migrator.js';
import { createPool } from '../../src/infrastructure/mysql/pool.js';

export const TEST_DB = 'ferreteria_test';

export async function prepareTestDatabase() {
  await runMigrations({ database: TEST_DB, logger: { info() {} } });
}

export function testPool() {
  return createPool({ database: TEST_DB, connectionLimit: 5 });
}
