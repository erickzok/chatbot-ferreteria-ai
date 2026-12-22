// Base de conocimiento (RAG): preguntas frecuentes del examen + respuestas aprendidas de consultas pendientes.
import { env } from '../config/env.js';
import { COLLECTIONS, getMilvus } from '../infrastructure/milvus/client.js';
import { hybridSearch } from '../infrastructure/milvus/hybridSearch.js';
import { embedMany, embedOne } from '../infrastructure/openai/embeddings.js';
import { faqRepository } from '../repositories/misc.js';

// BM25 sin normalizar: por encima de este valor hay coincidencia de términos significativos.
const MIN_KEYWORD_SCORE = 2.0;

const faqText = (f) => `Pregunta: ${f.question}\nRespuesta: ${f.answer}`;

export const knowledgeService = {
  /**
   * Busca en la base de conocimiento. Devuelve solo resultados con confianza mínima;
   * si no hay ninguno, el agente debe responder con la frase de "sin información".
   */
  async search(query, { limit = 3 } = {}) {
    const vector = await embedOne(query);
    const hits = await hybridSearch({
      collection: COLLECTIONS.faq,
      vector,
      text: query,
      limit,
      outputFields: ['id', 'category', 'question', 'answer'],
    });
    return hits
      .filter((h) => h.semanticScore >= env.FAQ_MIN_SCORE || h.keywordScore >= MIN_KEYWORD_SCORE)
      .map((h) => ({
        faqId: Number(h.id),
        category: h.category,
        question: h.question,
        answer: h.answer,
        semanticScore: Number(h.semanticScore.toFixed(3)),
        keywordScore: Number(h.keywordScore.toFixed(2)),
      }));
  },

  /** Indexa (upsert) un conjunto de FAQ en Milvus y las marca como sincronizadas. */
  async index(faqs) {
    if (!faqs.length) return 0;
    const vectors = await embedMany(faqs.map(faqText));
    const res = await getMilvus().upsert({
      collection_name: COLLECTIONS.faq,
      data: faqs.map((f, i) => ({
        id: f.id,
        category: f.category,
        question: f.question.slice(0, 1000),
        answer: f.answer.slice(0, 4000),
        text: faqText(f).slice(0, 6000),
        dense: vectors[i],
      })),
    });
    if (res.status?.error_code && res.status.error_code !== 'Success') throw new Error(`Upsert FAQ falló: ${res.status.reason}`);
    await faqRepository.markIndexed(faqs.map((f) => f.id));
    return faqs.length;
  },

  /** Agrega una respuesta aprendida (consulta pendiente resuelta por un administrador) a la base de conocimiento. */
  async learn({ question, answer }) {
    const id = await faqRepository.upsert({ category: 'aprendida', question, answer, source: 'admin' });
    await this.index([{ id, category: 'aprendida', question, answer }]);
    return id;
  },
};
