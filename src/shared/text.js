// Utilidades de texto: formato de moneda, limpieza de markdown para Messenger, partición de mensajes largos,
// validación de celular peruano y adaptación de texto para síntesis de voz.

export const formatPEN = (amount) => `S/ ${Number(amount).toFixed(2)}`;

/** Messenger no renderiza markdown: se convierten negritas/encabezados/viñetas a texto plano legible. */
export function stripMarkdown(text = '') {
  return text
    .replace(/```[\s\S]*?```/g, (m) => m.replace(/```\w*\n?/g, ''))
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/(^|\s)\*(?!\s)([^*\n]+?)\*(?=\s|$|[.,;:!?])/g, '$1$2')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*]\s+/gm, '• ')
    .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '$1: $2')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Divide un texto en partes de como máximo `max` caracteres respetando párrafos, luego líneas y luego palabras.
 * Messenger admite hasta 2000 caracteres por mensaje de texto.
 */
export function splitMessage(text, max = 2000) {
  if (!text) return [];
  if (text.length <= max) return [text];
  const parts = [];
  let rest = text;
  while (rest.length > max) {
    const window = rest.slice(0, max);
    let cut = window.lastIndexOf('\n\n');
    if (cut < max * 0.5) cut = window.lastIndexOf('\n');
    if (cut < max * 0.5) cut = window.lastIndexOf(' ');
    if (cut <= 0) cut = max;
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

/**
 * Normaliza un celular peruano: acepta "987654321", "987 654 321", "+51 987654321", "51987654321".
 * @returns {string|null} 9 dígitos que empiezan en 9, o null si no es válido.
 */
export function normalizePeruvianMobile(input) {
  if (!input) return null;
  let digits = String(input).replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('51')) digits = digits.slice(2);
  return /^9\d{8}$/.test(digits) ? digits : null;
}

/** Hace el texto más natural para TTS: montos en soles, sin viñetas ni emojis decorativos. */
export function toSpeechText(text = '') {
  return stripMarkdown(text)
    .replace(/S\/\s?(\d+)[.,](\d{2})/g, (_m, s, c) => (c === '00' ? `${s} soles` : `${s} soles con ${c} céntimos`))
    .replace(/S\/\s?(\d+)/g, '$1 soles')
    .replace(/^•\s*/gm, '')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
    .replace(/\n+/g, '. ')
    .replace(/\.\s*\./g, '.')
    .trim();
}

/** Normaliza texto para comparaciones flexibles (minúsculas, sin tildes ni signos). */
export function normalizeForMatch(text = '') {
  return text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w\s]/g, ' ').replace(/\s+/g, ' ').trim();
}
