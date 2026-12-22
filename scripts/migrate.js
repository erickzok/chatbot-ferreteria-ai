// Aplica las migraciones pendientes de MySQL.
import { migrate } from './lib/setup.js';
import { logger } from '../src/config/logger.js';
import { closePool } from '../src/infrastructure/mysql/pool.js';

const applied = await migrate(logger);
logger.info({ applied }, applied.length ? 'Migraciones aplicadas' : 'Sin migraciones pendientes');
await closePool();
