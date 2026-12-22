// Preparación completa e idempotente al arrancar el contenedor: migraciones → semilla → ingesta vectorial.
import { migrate, seed, ingest } from './lib/setup.js';
import { logger } from '../src/config/logger.js';
import { closePool } from '../src/infrastructure/mysql/pool.js';
import { closeMilvus } from '../src/infrastructure/milvus/client.js';

const started = Date.now();
await migrate(logger);
await seed({ logger });
await ingest({ logger });
logger.info({ ms: Date.now() - started }, 'Bootstrap completado');
await Promise.all([closePool(), closeMilvus()]);
