// Validación de firma y normalización de los eventos del webhook de Messenger.
import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Verifica X-Hub-Signature-256 = "sha256=" + HMAC-SHA256(app_secret, cuerpo_crudo).
 * Comparación en tiempo constante para no filtrar información por tiempos de respuesta.
 */
export function isValidSignature(rawBody, signatureHeader, appSecret) {
  if (!rawBody || !signatureHeader || !appSecret || !signatureHeader.startsWith('sha256=')) return false;
  const expected = Buffer.from(`sha256=${createHmac('sha256', appSecret).update(rawBody).digest('hex')}`);
  const received = Buffer.from(signatureHeader);
  return expected.length === received.length && timingSafeEqual(expected, received);
}

/**
 * Convierte el cuerpo del webhook en eventos normalizados que entiende el chatService.
 * Ignora ecos (mensajes enviados por la propia página), confirmaciones de entrega y de lectura.
 * @returns {Array<{ psid: string, eventKey: string, text: string, payload: string|null, attachments: any[], isPostback: boolean, timestamp: number }>}
 */
export function parseWebhookEvents(body) {
  if (body?.object !== 'page') return [];
  const events = [];
  for (const entry of body.entry ?? []) {
    for (const ev of entry.messaging ?? []) {
      const psid = ev.sender?.id;
      if (!psid) continue;
      if (ev.message) {
        if (ev.message.is_echo) continue;
        const m = ev.message;
        events.push({
          psid,
          eventKey: `mid:${m.mid}`,
          text: m.text ?? '',
          payload: m.quick_reply?.payload && m.quick_reply.payload !== m.text ? m.quick_reply.payload : null,
          attachments: (m.attachments ?? []).map((a) => ({
            type: a.payload?.sticker_id ? 'sticker' : a.type,
            url: a.payload?.url,
            stickerId: a.payload?.sticker_id,
          })),
          isPostback: false,
          timestamp: ev.timestamp,
        });
      } else if (ev.postback) {
        events.push({
          psid,
          eventKey: `pb:${ev.postback.mid ?? `${psid}:${ev.timestamp}`}`,
          text: '',
          payload: ev.postback.payload,
          attachments: [],
          isPostback: true,
          timestamp: ev.timestamp,
        });
      }
    }
  }
  return events;
}

/** Une varios mensajes seguidos de un mismo cliente en un solo turno (textos en orden + todos los adjuntos). */
export function mergeEvents(events) {
  return {
    ...events[events.length - 1],
    eventKey: events.map((e) => e.eventKey).join(','),
    text: events.map((e) => e.text).filter(Boolean).join('\n'),
    payload: events.map((e) => e.payload).filter(Boolean).at(-1) ?? null,
    attachments: events.flatMap((e) => e.attachments),
  };
}
