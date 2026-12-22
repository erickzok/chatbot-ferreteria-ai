// Elimina de la base de conocimiento (MySQL + Milvus) las respuestas aprendidas en pruebas (source = 'admin').
import { getPool, closePool } from '../../src/infrastructure/mysql/pool.js';
import { getMilvus, closeMilvus, COLLECTIONS } from '../../src/infrastructure/milvus/client.js';

const [rows] = await getPool().query("SELECT id, question FROM faqs WHERE source = 'admin'");
if (rows.length) {
  const ids = rows.map((r) => Number(r.id));
  await getMilvus().delete({ collection_name: COLLECTIONS.faq, filter: `id in [${ids.join(',')}]` });
  await getPool().query('UPDATE pending_questions SET faq_id = NULL WHERE faq_id IN (?)', [ids]);
  await getPool().query('DELETE FROM faqs WHERE id IN (?)', [ids]);
}
console.log('Respuestas aprendidas eliminadas:', rows.map((r) => `#${r.id} ${r.question}`));
await Promise.all([closePool(), closeMilvus()]);
