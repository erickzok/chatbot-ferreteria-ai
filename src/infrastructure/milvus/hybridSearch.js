// Búsqueda híbrida: una búsqueda semántica (vector denso, COSINE) y una léxica (BM25) en paralelo,
// fusionadas con Reciprocal Rank Fusion. A diferencia del reranker del servidor, aquí se conservan los
// puntajes originales de cada vía, que sirven como "confianza" para decidir si un resultado es relevante.
import { getMilvus } from './client.js';

const RRF_K = 60;

/**
 * @param {{ collection: string, vector: number[], text: string, limit?: number, outputFields: string[], filter?: string }} p
 * @returns {Promise<Array<Record<string, any> & { id: number|string, semanticScore: number, keywordScore: number, rrf: number }>>}
 */
export async function hybridSearch({ collection, vector, text, limit = 5, outputFields, filter = '' }) {
  const milvus = getMilvus();
  const candidates = Math.max(limit * 2, 8);
  const [dense, sparse] = await Promise.all([
    milvus.search({ collection_name: collection, data: [vector], anns_field: 'dense', limit: candidates, output_fields: outputFields, filter }),
    milvus
      .search({ collection_name: collection, data: [text], anns_field: 'sparse', limit: candidates, output_fields: outputFields, filter, params: { drop_ratio_search: 0 } })
      .catch(() => ({ results: [] })), // si BM25 falla, se degrada a búsqueda solo semántica
  ]);

  const merged = new Map();
  const add = (results, field) => {
    (results || []).forEach((r, rank) => {
      const key = String(r.id);
      const entry = merged.get(key) || { ...r, semanticScore: 0, keywordScore: 0, rrf: 0 };
      entry[field] = Number(r.score);
      entry.rrf += 1 / (RRF_K + rank + 1);
      merged.set(key, entry);
    });
  };
  add(dense.results, 'semanticScore');
  add(sparse.results, 'keywordScore');

  return [...merged.values()]
    .sort((a, b) => b.rrf - a.rrf)
    .slice(0, limit)
    .map(({ score, ...rest }) => rest);
}
