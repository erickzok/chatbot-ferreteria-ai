// Fábricas (singleton) de la persistencia de LangGraph para la aplicación.
import { env } from '../../config/env.js';
import { getPool } from '../../infrastructure/mysql/pool.js';
import { COLLECTIONS, getMilvus } from '../../infrastructure/milvus/client.js';
import { embedMany } from '../../infrastructure/openai/embeddings.js';
import { MySQLSaver } from './MySQLSaver.js';
import { MySQLStore } from './MySQLStore.js';

let checkpointer;
let store;

/** Memoria de corto plazo: estado del grafo por conversación (thread). */
export function getCheckpointer() {
  if (!checkpointer) checkpointer = new MySQLSaver(getPool());
  return checkpointer;
}

/** Memoria de largo plazo: hechos del cliente entre conversaciones, con búsqueda semántica en Milvus. */
export function getStore() {
  if (!store) {
    store = new MySQLStore(getPool(), {
      index: { milvus: getMilvus(), collection: COLLECTIONS.memory, embed: embedMany, fields: ['text'] },
    });
  }
  return store;
}

export const memoryNamespace = (customerId) => ['customers', String(customerId), 'memories'];
export const MEMORY_MIN_SCORE = env.MEMORY_MIN_SCORE;
