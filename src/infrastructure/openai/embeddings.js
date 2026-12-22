// Generación de embeddings con caché LRU en memoria para consultas repetidas (ahorra latencia y costo).
import { env } from '../../config/env.js';
import { ExternalServiceError } from '../../shared/errors.js';
import { openai } from './client.js';

const CACHE_MAX = 500;
const cache = new Map();

function remember(key, vector) {
  cache.set(key, vector);
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
}

/**
 * @param {string[]} texts
 * @returns {Promise<number[][]>} un vector por texto, en el mismo orden
 */
export async function embedMany(texts) {
  const result = new Array(texts.length);
  const missing = [];
  texts.forEach((t, i) => {
    const key = t.trim();
    if (cache.has(key)) result[i] = cache.get(key);
    else missing.push(i);
  });
  // La API admite lotes; se envían en bloques de 100 por prudencia.
  for (let start = 0; start < missing.length; start += 100) {
    const batch = missing.slice(start, start + 100);
    try {
      const res = await openai.embeddings.create({
        model: env.OPENAI_EMBEDDING_MODEL,
        input: batch.map((i) => texts[i].trim()),
        dimensions: env.OPENAI_EMBEDDING_DIM,
      });
      res.data.forEach((d, j) => {
        const i = batch[j];
        result[i] = d.embedding;
        remember(texts[i].trim(), d.embedding);
      });
    } catch (err) {
      throw new ExternalServiceError('openai-embeddings', err.message, err);
    }
  }
  return result;
}

export async function embedOne(text) {
  const [vector] = await embedMany([text]);
  return vector;
}
