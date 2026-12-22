// Cliente oficial de OpenAI (embeddings, audio, visión e imágenes) y fábrica de modelos de chat de LangChain
// (agente de LangGraph). Reintentos con backoff exponencial y tiempo máximo por llamada.
import OpenAI from 'openai';
import { ChatOpenAI } from '@langchain/openai';
import { env } from '../../config/env.js';

export const openai = new OpenAI({
  apiKey: env.OPENAI_API_KEY,
  timeout: env.OPENAI_TIMEOUT_MS,
  maxRetries: 3,
});

/**
 * Modelo principal del agente: API de Responses con razonamiento configurable.
 * (En Chat Completions los modelos GPT-5.x no admiten herramientas con razonamiento activo).
 */
export function createAgentModel(overrides = {}) {
  return new ChatOpenAI({
    model: env.OPENAI_CHAT_MODEL,
    apiKey: env.OPENAI_API_KEY,
    useResponsesApi: true,
    reasoning: { effort: env.OPENAI_REASONING_EFFORT },
    timeout: env.OPENAI_TIMEOUT_MS,
    maxRetries: 3,
    ...overrides,
  });
}

/** Modelo rápido y económico para tareas auxiliares (clasificar, resumir, extraer memorias). */
export function createFastModel(overrides = {}) {
  return new ChatOpenAI({
    model: env.OPENAI_FAST_MODEL,
    apiKey: env.OPENAI_API_KEY,
    useResponsesApi: true,
    reasoning: { effort: 'low' },
    timeout: env.OPENAI_TIMEOUT_MS,
    maxRetries: 3,
    ...overrides,
  });
}
