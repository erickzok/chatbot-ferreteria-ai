// Extracción de memorias de largo plazo en segundo plano (no retrasa la respuesta al cliente).
import { randomUUID } from 'node:crypto';
import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import { z } from 'zod';
import { logger } from '../config/logger.js';
import { createFastModel } from '../infrastructure/openai/client.js';
import { MEMORY_EXTRACTION_PROMPT } from '../agent/prompts/auxiliaryPrompts.js';
import { getStore, memoryNamespace } from '../agent/persistence/index.js';

const schema = z.object({ recuerdos: z.array(z.string().max(200)).max(3) });

export const memoryService = {
  async extract({ customerId, userText, assistantText }) {
    if (!userText || userText.length < 15) return [];
    const store = getStore();
    const ns = memoryNamespace(customerId);
    const existing = (await store.search(ns, { limit: 30 })).map((i) => i.value.text);
    const extractor = createFastModel().withStructuredOutput(schema, { name: 'extraer_recuerdos' });
    const { recuerdos } = await extractor.invoke([
      new SystemMessage(MEMORY_EXTRACTION_PROMPT),
      new HumanMessage(`Recuerdos existentes: ${existing.length ? existing.join(' | ') : '(ninguno)'}\n\nCliente: ${userText}\nAsistente: ${assistantText}`),
    ]);
    for (const text of recuerdos) {
      await store.put(ns, randomUUID(), { text, source: 'extraccion', createdAt: new Date().toISOString() });
    }
    if (recuerdos.length) logger.info({ customerId, count: recuerdos.length }, 'Memorias de largo plazo guardadas');
    return recuerdos;
  },

  /** Lanza la extracción sin esperar el resultado; los errores solo se registran. */
  extractInBackground(args) {
    this.extract(args).catch((err) => logger.warn({ err: err.message }, 'Falló la extracción de memorias'));
  },
};
