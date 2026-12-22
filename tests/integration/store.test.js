// Integración del MySQLStore (memoria de largo plazo): CRUD, filtros, namespaces y búsqueda semántica en Milvus.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MySQLStore } from '../../src/agent/persistence/MySQLStore.js';
import { COLLECTIONS, ensureCollections, getMilvus, closeMilvus } from '../../src/infrastructure/milvus/client.js';
import { env } from '../../src/config/env.js';
import { prepareTestDatabase, testPool } from '../helpers/db.js';

// Embeddings deterministas de prueba (sin llamar a OpenAI): vector "one-hot" según una palabra clave.
const KEYWORDS = ['obra', 'pintura', 'tarde'];
const fakeEmbed = async (texts) =>
  texts.map((t) => {
    const v = new Array(env.OPENAI_EMBEDDING_DIM).fill(0.001);
    KEYWORDS.forEach((k, i) => { if (t.toLowerCase().includes(k)) v[i] = 1; });
    return v;
  });

let db;
let store;
const ns = ['pruebas', 'cliente-1', 'memories'];

beforeAll(async () => {
  await prepareTestDatabase();
  await ensureCollections({ info() {} });
  db = testPool();
  await db.query('DELETE FROM lg_store');
  store = new MySQLStore(db, { index: { milvus: getMilvus(), collection: COLLECTIONS.memory, embed: fakeEmbed, fields: ['text'] } });
});

afterAll(async () => {
  for (const item of await store.search(['pruebas'], { limit: 100 })) await store.delete(item.namespace, item.key);
  await db.end();
  await closeMilvus();
});

describe('MySQLStore', () => {
  it('put/get/delete', async () => {
    await store.put(ns, 'k1', { text: 'Está construyendo una obra en Comas', tipo: 'proyecto', prioridad: 3 });
    const item = await store.get(ns, 'k1');
    expect(item.value.text).toContain('obra');
    expect(item.namespace).toEqual(ns);
    await store.delete(ns, 'k1');
    expect(await store.get(ns, 'k1')).toBeNull();
  });

  it('search por prefijo con filtros y operadores', async () => {
    await store.put(ns, 'a', { text: 'Prefiere entregas por la tarde', prioridad: 1 });
    await store.put(ns, 'b', { text: 'Compra pintura para interiores', prioridad: 5 });
    const all = await store.search(['pruebas'], { limit: 10 });
    expect(all.length).toBeGreaterThanOrEqual(2);
    const high = await store.search(ns, { filter: { prioridad: { $gte: 3 } } });
    expect(high.map((i) => i.key)).toEqual(['b']);
  });

  it('búsqueda semántica: Milvus encuentra el recuerdo más afín y devuelve el item desde MySQL', async () => {
    await store.put(ns, 'c', { text: 'Su obra queda en San Juan de Lurigancho' });
    await new Promise((r) => setTimeout(r, 1500)); // consistencia eventual de Milvus
    const [best] = await store.search(ns, { query: '¿dónde está la obra?', limit: 1 });
    expect(best.key).toBe('c');
    expect(best.score).toBeGreaterThan(0.5);
  });

  it('listNamespaces con prefijo y profundidad', async () => {
    const list = await store.listNamespaces({ prefix: ['pruebas'], maxDepth: 2 });
    expect(list).toContainEqual(['pruebas', 'cliente-1']);
  });
});
