// Diagnóstico de la búsqueda híbrida: muestra puntajes semánticos y BM25 para calibrar umbrales.
import { knowledgeService } from '../../src/services/knowledgeService.js';
import { COLLECTIONS } from '../../src/infrastructure/milvus/client.js';
import { hybridSearch } from '../../src/infrastructure/milvus/hybridSearch.js';
import { embedOne } from '../../src/infrastructure/openai/embeddings.js';
import { closePool } from '../../src/infrastructure/mysql/pool.js';
import { closeMilvus } from '../../src/infrastructure/milvus/client.js';

const productos = ['una wincha', 'varillas de fierro', 'algo para pintar la sala', 'focos ahorradores', 'llave para tubos', 'rotomartillo', 'martillo', 'tubos de PVC', 'cemento', 'guantes', 'serrucho', 'clavos de 2 pulgadas', 'calamina'];
const faqs = ['¿abren el domingo?', '¿puedo pagar con yape?', '¿hacen delivery?', '¿a qué hora cierran?', '¿cuánto cuesta el delivery?', '¿tienen estacionamiento?', '¿qué necesito para hacer un pedido?', '¿atienden en navidad?', 'para qué sirve el fierro corrugado', '¿dan factura?'];
const show = async (col, q, fields) => {
  const hits = await hybridSearch({ collection: col, vector: await embedOne(q), text: q, limit: 3, outputFields: fields });
  return hits.map((h) => `${(h.name || h.question || '').slice(0, 38)} [sem ${h.semanticScore.toFixed(3)} | bm25 ${h.keywordScore.toFixed(2)}]`).join('  ·  ');
};
console.log('=== PRODUCTOS');
for (const q of productos) console.log(`${q.padEnd(26)} → ${await show(COLLECTIONS.products, q, ['id', 'name'])}`);
console.log('=== FAQ');
for (const q of faqs) console.log(`${q.padEnd(34)} → ${await show(COLLECTIONS.faq, q, ['id', 'question'])}`);
await Promise.all([closePool(), closeMilvus()]);
