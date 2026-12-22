// Comprensión de la entrada multimodal: convierte lo que envía el cliente (texto, nota de voz, imagen, botón)
// en un único texto que el agente entiende, y guarda una copia privada del archivo para auditoría.
import { analyzeImage, transcribeAudio } from '../infrastructure/openai/media.js';
import { saveMedia } from '../infrastructure/storage/mediaStore.js';
import { productRepository } from '../repositories/productRepository.js';
import { logger } from '../config/logger.js';
import { AppError } from '../shared/errors.js';

const MAX_MEDIA_BYTES = 20 * 1024 * 1024;
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'audio/mp4': 'mp4', 'audio/mpeg': 'mp3', 'audio/ogg': 'ogg', 'audio/webm': 'webm', 'audio/wav': 'wav', 'video/mp4': 'mp4' };

/** Descarga un adjunto (p. ej. el CDN de Messenger) con límite de tamaño y tiempo. */
export async function downloadMedia(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new AppError(`No se pudo descargar el adjunto (HTTP ${res.status})`, { status: 502, code: 'MEDIA_DOWNLOAD_FAILED' });
  const size = Number(res.headers.get('content-length') || 0);
  if (size > MAX_MEDIA_BYTES) throw new AppError('El archivo es demasiado grande', { status: 413, code: 'MEDIA_TOO_LARGE' });
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length > MAX_MEDIA_BYTES) throw new AppError('El archivo es demasiado grande', { status: 413, code: 'MEDIA_TOO_LARGE' });
  return { buffer, mimeType: (res.headers.get('content-type') || '').split(';')[0] };
}

const URL_MIME = { mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', webm: 'audio/webm', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
function mimeFromUrl(url) {
  const ext = url ? new URL(url).pathname.split('.').pop()?.toLowerCase() : null;
  return ext ? URL_MIME[ext] : undefined;
}

async function resolveAttachment(att) {
  if (att.buffer) return { buffer: att.buffer, mimeType: att.mimeType };
  if (att.base64) return { buffer: Buffer.from(att.base64, 'base64'), mimeType: att.mimeType };
  if (att.url) {
    const dl = await downloadMedia(att.url);
    return { buffer: dl.buffer, mimeType: att.mimeType || dl.mimeType };
  }
  throw new AppError('Adjunto sin contenido', { status: 400, code: 'EMPTY_ATTACHMENT' });
}

const simplePayloads = {
  GET_STARTED: 'Hola',
  MENU_CATALOG: 'Quiero ver el catálogo de productos.',
  MENU_MY_ORDERS: 'Quiero consultar el estado de mis pedidos.',
  MENU_HOURS: '¿Cuál es el horario de atención y qué medios de pago aceptan?',
  CONFIRM_ORDER: 'Sí, confirmo el pedido.',
  CANCEL_ORDER: 'Quiero cancelar el pedido.',
  MODIFY_ORDER: 'Quiero modificar el pedido.',
};

/** Traduce el payload de un botón/postback a lenguaje natural para el agente. */
export async function payloadToText(payload) {
  if (!payload) return null;
  const [type, arg] = String(payload).split(':');
  if (simplePayloads[type]) return simplePayloads[type];
  if (type === 'ADD_TO_ORDER' || type === 'PRODUCT_PHOTO') {
    const product = await productRepository.findById(Number(arg));
    if (!product) return null;
    return type === 'ADD_TO_ORDER' ? `Quiero agregar al pedido: ${product.name}.` : `Muéstrame la foto de ${product.name}.`;
  }
  return null;
}

function describeImage(a) {
  const productos = (a.productos_mencionados || []).map((p) => (p.cantidad ? `${p.cantidad} × ${p.producto}` : p.producto)).join(', ');
  return [
    `[Imagen enviada por el cliente — tipo: ${a.tipo}] ${a.descripcion}`,
    a.texto_visible ? `Texto visible en la imagen: "${a.texto_visible}"` : '',
    productos ? `Productos identificados: ${productos}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * @param {{ text?: string, payload?: string, attachments?: Array<{ type: 'image'|'audio'|'file'|'sticker', url?: string, base64?: string, buffer?: Buffer, mimeType?: string }> }} input
 * @returns {Promise<{ text: string, media: object|null, hasAudio: boolean, source: string }>}
 */
export async function understandInput(input = {}) {
  const parts = [];
  let media = null;
  let hasAudio = false;
  let source = 'text';

  const fromPayload = await payloadToText(input.payload);
  if (fromPayload) {
    parts.push(fromPayload);
    source = 'button';
  }
  if (input.text?.trim()) parts.push(input.text.trim());

  for (const att of input.attachments ?? []) {
    try {
      if (att.type === 'sticker' || att.stickerId) {
        parts.push('👍');
        continue;
      }
      // Un archivo genérico (p. ej. un .mp3 adjuntado en Messenger) se descarga y se clasifica por su tipo real.
      const { buffer, mimeType: resolvedMime } = await resolveAttachment(att);
      const mimeType = resolvedMime && resolvedMime !== 'application/octet-stream' ? resolvedMime : mimeFromUrl(att.url) || resolvedMime || '';
      const isAudio = att.type === 'audio' || mimeType.startsWith('audio/') || mimeType === 'video/mp4' && att.type !== 'image';
      const isImage = att.type === 'image' || mimeType.startsWith('image/');
      if (!isAudio && !isImage) {
        parts.push('[El cliente envió un archivo que no es imagen ni audio]');
        continue;
      }
      const stored = await saveMedia(buffer, {
        ext: EXT[mimeType] || (isAudio ? 'mp4' : 'jpg'),
        visibility: 'private',
        prefix: isAudio ? 'in-audio' : 'in-image',
        mimeType,
      });
      if (isAudio) {
        const transcript = await transcribeAudio(buffer, mimeType || 'audio/mp4');
        hasAudio = true;
        source = 'audio';
        parts.push(transcript ? `[Nota de voz del cliente, transcrita]: "${transcript}"` : '[Nota de voz sin contenido audible]');
        media = { kind: 'audio', transcript, storedFile: stored.fileName };
      } else {
        const analysis = await analyzeImage(buffer, mimeType || 'image/jpeg', input.text || '');
        source = 'image';
        parts.push(describeImage(analysis));
        media = { kind: 'image', imageAnalysis: analysis, storedFile: stored.fileName };
      }
    } catch (err) {
      logger.warn({ err: err.message, type: att.type }, 'No se pudo procesar un adjunto');
      parts.push('[El cliente envió un adjunto que no se pudo procesar]');
    }
  }

  return { text: parts.join('\n').trim() || '(mensaje vacío)', media, hasAudio, source };
}
