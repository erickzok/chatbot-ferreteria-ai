// Cliente de Milvus y definición de las colecciones vectoriales.
//
// faq_knowledge    → preguntas frecuentes + respuestas aprendidas (RAG de la base de conocimiento)
// product_catalog  → nombre, descripción y sinónimos de cada producto (búsqueda semántica del catálogo)
// memory_index     → índice semántico de las memorias de largo plazo de cada cliente (Store de LangGraph)
//
// faq_knowledge y product_catalog usan búsqueda HÍBRIDA: vector denso (embeddings de OpenAI) + BM25 de texto completo
// generado por Milvus, combinados con RRF. Así se entiende la intención ("algo para medir") y también pesan
// términos exactos ("Stillson", "E27", "1/2").
import { MilvusClient, DataType, FunctionType } from '@zilliz/milvus2-sdk-node';
import { env } from '../../config/env.js';

export const COLLECTIONS = Object.freeze({
  faq: 'faq_knowledge',
  products: 'product_catalog',
  memory: 'memory_index',
});

// Analizador de texto en español: minúsculas, sin tildes, raíz de palabras y sin palabras vacías.
const SPANISH_ANALYZER = {
  tokenizer: 'standard',
  filter: ['lowercase', 'asciifolding', { type: 'stop', stop_words: ['_spanish_'] }, { type: 'stemmer', language: 'spanish' }],
};

let client;
export function getMilvus() {
  if (!client) {
    client = new MilvusClient({ address: env.MILVUS_ADDRESS, token: env.MILVUS_TOKEN || undefined, timeout: 20_000 });
  }
  return client;
}

export async function closeMilvus() {
  if (client) {
    await client.closeConnection().catch(() => {});
    client = undefined;
  }
}

function hybridFields(extra) {
  return [
    ...extra,
    { name: 'text', data_type: DataType.VarChar, max_length: 6000, enable_analyzer: true, analyzer_params: SPANISH_ANALYZER },
    { name: 'dense', data_type: DataType.FloatVector, dim: env.OPENAI_EMBEDDING_DIM },
    { name: 'sparse', data_type: DataType.SparseFloatVector },
  ];
}

const hybridFunctions = [
  { name: 'text_bm25', type: FunctionType.BM25, input_field_names: ['text'], output_field_names: ['sparse'], params: {} },
];

const hybridIndexes = [
  { field_name: 'dense', index_type: 'AUTOINDEX', metric_type: 'COSINE' },
  { field_name: 'sparse', index_type: 'SPARSE_INVERTED_INDEX', metric_type: 'BM25', params: { inverted_index_algo: 'DAAT_MAXSCORE' } },
];

const DEFINITIONS = {
  [COLLECTIONS.faq]: {
    description: 'Base de conocimiento: preguntas frecuentes y respuestas aprendidas',
    fields: hybridFields([
      { name: 'id', data_type: DataType.Int64, is_primary_key: true, autoID: false },
      { name: 'category', data_type: DataType.VarChar, max_length: 40 },
      { name: 'question', data_type: DataType.VarChar, max_length: 1000 },
      { name: 'answer', data_type: DataType.VarChar, max_length: 4000 },
    ]),
    functions: hybridFunctions,
    index_params: hybridIndexes,
  },
  [COLLECTIONS.products]: {
    description: 'Catálogo de productos para búsqueda semántica (precio y stock viven en MySQL)',
    fields: hybridFields([
      { name: 'id', data_type: DataType.Int64, is_primary_key: true, autoID: false },
      { name: 'name', data_type: DataType.VarChar, max_length: 200 },
    ]),
    functions: hybridFunctions,
    index_params: hybridIndexes,
  },
  [COLLECTIONS.memory]: {
    description: 'Índice semántico de memorias de largo plazo por cliente (LangGraph Store)',
    fields: [
      { name: 'id', data_type: DataType.VarChar, max_length: 64, is_primary_key: true, autoID: false },
      { name: 'namespace', data_type: DataType.VarChar, max_length: 255 },
      { name: 'item_key', data_type: DataType.VarChar, max_length: 191 },
      { name: 'text', data_type: DataType.VarChar, max_length: 4000 },
      { name: 'dense', data_type: DataType.FloatVector, dim: env.OPENAI_EMBEDDING_DIM },
    ],
    index_params: [{ field_name: 'dense', index_type: 'AUTOINDEX', metric_type: 'COSINE' }],
  },
};

/** Crea (si no existen) y carga en memoria las colecciones. Idempotente. */
export async function ensureCollections(logger = console) {
  const milvus = getMilvus();
  for (const [name, def] of Object.entries(DEFINITIONS)) {
    const { value: exists } = await milvus.hasCollection({ collection_name: name });
    if (!exists) {
      const res = await milvus.createCollection({ collection_name: name, ...def, enable_dynamic_field: false });
      if (res.error_code && res.error_code !== 'Success') throw new Error(`No se pudo crear ${name}: ${res.reason}`);
      logger.info({ collection: name }, 'Colección de Milvus creada');
    }
    await milvus.loadCollection({ collection_name: name });
  }
}

/** Cantidad de entidades de una colección (para saber si hace falta la ingesta inicial). */
export async function countEntities(collection) {
  const res = await getMilvus().query({ collection_name: collection, output_fields: ['count(*)'], filter: '' });
  return Number(res.data?.[0]?.['count(*)'] ?? 0);
}
