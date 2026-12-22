// Guardas deterministas sobre la respuesta del modelo. El prompt ya pide estas reglas; aquí se GARANTIZAN.
import { PHRASES } from '../config/business.js';
import { normalizeForMatch, stripMarkdown } from '../shared/text.js';

/** Texto plano de un mensaje de LangChain (string o bloques de contenido de la API de Responses). */
export function messageText(message) {
  if (!message) return '';
  const { content } = message;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .filter((b) => b && (b.type === 'text' || b.type === 'output_text'))
      .map((b) => b.text)
      .join('');
  }
  return '';
}

const typeOf = (m) => (typeof m?.getType === 'function' ? m.getType() : m?._getType?.());

/** Nombres de las herramientas que el agente usó desde el último mensaje del cliente. */
export function toolsUsedThisTurn(messages = []) {
  const used = [];
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (typeOf(m) === 'human') break;
    if (typeOf(m) === 'ai') for (const call of m.tool_calls ?? []) used.push(call.name);
  }
  return used;
}

/** Último mensaje del asistente que tiene texto (no una llamada a herramienta vacía). */
export function lastAssistantText(messages = []) {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (typeOf(m) === 'human') break;
    if (typeOf(m) === 'ai') {
      const text = messageText(m).trim();
      if (text) return text;
    }
  }
  return '';
}

/**
 * Aplica las reglas obligatorias del examen y el formato del canal.
 * @param {string} text respuesta del modelo
 * @param {{ isFirstContact?: boolean, askedPendingQuestion?: boolean }} ctx
 */
export function applyGuardrails(text, { isFirstContact = false, askedPendingQuestion = false } = {}) {
  let out = stripMarkdown(text || '');

  // Regla "sin información": si se registró una consulta pendiente, la frase exacta debe estar presente.
  if (askedPendingQuestion && !normalizeForMatch(out).includes(normalizeForMatch(PHRASES.noInformation))) {
    out = [PHRASES.noInformation, out].filter(Boolean).join('\n');
  }

  // Regla de primer contacto: la respuesta comienza exactamente con el saludo exigido.
  if (isFirstContact) {
    const greetingNorm = normalizeForMatch(PHRASES.greeting);
    if (normalizeForMatch(out).startsWith(greetingNorm)) {
      // Ya saludó con otra puntuación/variante: se reemplaza el prefijo por la frase exacta.
      const end = out.indexOf('?');
      if (end > -1 && end < PHRASES.greeting.length + 10) out = `${PHRASES.greeting}${out.slice(end + 1)}`;
    } else {
      const lines = out.split('\n');
      // Evita un doble saludo ("¡Hola! …") quitando un saludo genérico corto en la primera línea.
      if (lines.length && /^¡?\s*hola\b/i.test(lines[0].trim()) && lines[0].trim().length <= 40) lines.shift();
      out = [PHRASES.greeting, lines.join('\n').trim()].filter(Boolean).join('\n\n');
    }
  }

  return out.replace(/\n{3,}/g, '\n\n').trim();
}

/** Montos "S/ x.xx" del texto que no corresponden a ningún valor verificado (para auditoría/registro). */
export function unverifiedAmounts(text, allowed = []) {
  const allowedSet = new Set(allowed.map((n) => Number(n).toFixed(2)));
  const found = [...(text || '').matchAll(/S\/\s?(\d+(?:[.,]\d{1,2})?)/g)].map((m) => Number(m[1].replace(',', '.')).toFixed(2));
  return found.filter((v) => !allowedSet.has(v));
}
