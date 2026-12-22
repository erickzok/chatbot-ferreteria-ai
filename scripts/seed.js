// Carga el catálogo y las preguntas frecuentes del examen. Uso: npm run db:seed [-- --reset-stock]
import { seed } from './lib/setup.js';
import { logger } from '../src/config/logger.js';
import { closePool } from '../src/infrastructure/mysql/pool.js';

await seed({ resetStock: process.argv.includes('--reset-stock'), logger });
await closePool();
