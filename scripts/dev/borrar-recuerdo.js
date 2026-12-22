// Borra del Store (MySQL + Milvus) los recuerdos de un cliente que contengan un texto. Uso: node scripts/dev/borrar-recuerdo.js <customerId> "<texto>"
import { getStore, memoryNamespace } from '../../src/agent/persistence/index.js';
import { closePool } from '../../src/infrastructure/mysql/pool.js';
import { closeMilvus } from '../../src/infrastructure/milvus/client.js';
const [customerId, needle] = process.argv.slice(2);
const store = getStore();
for (const item of await store.search(memoryNamespace(customerId), { limit: 100 })) {
  if (item.value.text.toLowerCase().includes(needle.toLowerCase())) { await store.delete(item.namespace, item.key); console.log('borrado:', item.value.text); }
}
await Promise.all([closePool(), closeMilvus()]);
