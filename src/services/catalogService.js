// Catálogo: búsqueda semántica en Milvus para entender cómo piden los clientes un producto,
// y precio/stock SIEMPRE desde MySQL (fuente de verdad transaccional).
import { env } from '../config/env.js';
import { COLLECTIONS, getMilvus } from '../infrastructure/milvus/client.js';
import { hybridSearch } from '../infrastructure/milvus/hybridSearch.js';
import { embedMany, embedOne } from '../infrastructure/openai/embeddings.js';
import { productRepository } from '../repositories/productRepository.js';

const MIN_KEYWORD_SCORE = 2.0;

export const productText = (p) => `${p.name}. ${p.description} También conocido como: ${p.searchTerms || ''}`;

/** Vista del producto que se entrega al agente (datos verificados de MySQL). */
export const productView = (p) => ({
  producto_id: p.id,
  nombre: p.name,
  descripcion: p.description,
  precio: p.price,
  unidad: p.unitLabel,
  stock_disponible: p.stock,
  disponible: p.stock > 0,
});

export const catalogService = {
  /**
   * @returns {Promise<Array<ReturnType<typeof productView> & { relevancia: number }>>}
   */
  async search(query, { limit = 5 } = {}) {
    const vector = await embedOne(query);
    const hits = await hybridSearch({ collection: COLLECTIONS.products, vector, text: query, limit, outputFields: ['id', 'name'] });
    const relevant = hits.filter((h) => h.semanticScore >= env.PRODUCT_MIN_SCORE || h.keywordScore >= MIN_KEYWORD_SCORE);
    if (!relevant.length) return [];
    const products = await productRepository.findByIds(relevant.map((h) => Number(h.id)));
    const byId = new Map(products.map((p) => [p.id, p]));
    return relevant
      .filter((h) => byId.has(Number(h.id)))
      .map((h) => ({ ...productView(byId.get(Number(h.id))), relevancia: Number(h.semanticScore.toFixed(3)) }));
  },

  async listAll() {
    return (await productRepository.listActive()).map(productView);
  },

  /** Indexa (upsert) productos en Milvus: nombre + descripción + sinónimos locales. */
  async index(products) {
    if (!products.length) return 0;
    const vectors = await embedMany(products.map(productText));
    const res = await getMilvus().upsert({
      collection_name: COLLECTIONS.products,
      data: products.map((p, i) => ({ id: p.id, name: p.name, text: productText(p).slice(0, 6000), dense: vectors[i] })),
    });
    if (res.status?.error_code && res.status.error_code !== 'Success') throw new Error(`Upsert productos falló: ${res.status.reason}`);
    return products.length;
  },
};
