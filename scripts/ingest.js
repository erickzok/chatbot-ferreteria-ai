// Genera embeddings y sincroniza MySQL → Milvus. Uso: npm run ingest [-- --full]
import { ingest } from './lib/setup.js';
import { logger } from '../src/config/logger.js';
import { closePool } from '../src/infrastructure/mysql/pool.js';
import { closeMilvus } from '../src/infrastructure/milvus/client.js';

await ingest({ full: process.argv.includes('--full'), logger });
await Promise.all([closePool(), closeMilvus()]);
