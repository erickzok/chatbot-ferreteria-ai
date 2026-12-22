// Canal Messenger: recibe eventos normalizados, los encola por cliente, invoca el chatService
// y entrega la respuesta con los componentes nativos de Messenger.
import { env, messengerEnabled } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { PHRASES } from '../../config/business.js';
import { KeyedQueue } from '../../shared/keyedQueue.js';
import { handleIncomingMessage } from '../../services/chatService.js';
import { customerRepository } from '../../repositories/customerRepository.js';
import { eventRepository } from '../../repositories/misc.js';
import { graphApi } from './graphApi.js';
import { cacheProductAttachment, renderForMessenger } from './renderer.js';
import { mergeEvents } from './webhookParser.js';

const log = logger.child({ channel: 'messenger' });

/** Envía en orden los pasos generados por el renderer (subiendo adjuntos cuando hace falta). */
export async function deliverToMessenger(psid, response, messagingType = 'RESPONSE') {
  const steps = await renderForMessenger(response);
  for (const step of steps) {
    try {
      if (step.message) {
        await graphApi.sendMessage(psid, step.message, messagingType);
      } else if (step.upload) {
        const id = await graphApi.uploadAttachment(step.upload.filePath, step.upload);
        if (step.upload.cacheProductId) await cacheProductAttachment(step.upload.cacheProductId, id);
        await graphApi.sendMessage(psid, step.buildMessage(id), messagingType);
      }
    } catch (err) {
      // Un componente que falla (p. ej. una plantilla) no debe impedir que lleguen los demás.
      log.warn({ err: err.message }, 'No se pudo enviar un paso de la respuesta');
    }
  }
}

async function processEvent(psid, event) {
  await graphApi.senderAction(psid, 'mark_seen');
  await graphApi.senderAction(psid, 'typing_on');
  // Mantiene visible "escribiendo…" mientras el agente trabaja (Messenger lo apaga a los ~20 s).
  const keepTyping = setInterval(() => graphApi.senderAction(psid, 'typing_on'), 15_000);
  try {
    let displayName = null;
    const known = await customerRepository.findOrCreate('messenger', psid).then((r) => r.customer).catch(() => null);
    if (known && !known.displayName) {
      const profile = await graphApi.getProfile(psid);
      if (profile?.first_name) {
        displayName = [profile.first_name, profile.last_name].filter(Boolean).join(' ');
        await customerRepository.setDisplayName(known.id, displayName);
      }
    }
    await handleIncomingMessage(
      {
        channel: 'messenger',
        externalId: psid,
        displayName,
        text: event.text,
        payload: event.payload,
        attachments: event.attachments,
        externalMessageId: event.eventKey.slice(0, 191),
      },
      {
        onResponse: async (response) => {
          clearInterval(keepTyping);
          await deliverToMessenger(psid, response);
        },
      },
    );
  } finally {
    clearInterval(keepTyping);
    await graphApi.senderAction(psid, 'typing_off');
  }
}

export const messengerQueue = new KeyedQueue({
  debounceMs: env.MESSAGE_DEBOUNCE_MS,
  merge: mergeEvents,
  process: processEvent,
  onError: async (err, psid) => {
    log.error({ err: err.message, psid }, 'Error procesando evento de Messenger');
    await graphApi.sendMessage(psid, { text: PHRASES.technicalError }).catch(() => {});
  },
});

/** Registra el evento (idempotencia) y lo encola. Devuelve false si era un reintento ya procesado. */
export async function enqueueMessengerEvent(event) {
  if (!messengerEnabled) {
    log.warn('Evento recibido pero el canal Messenger no está configurado');
    return false;
  }
  const isNew = await eventRepository.markProcessed(event.eventKey, 'messenger');
  if (!isNew) {
    log.info({ eventKey: event.eventKey }, 'Evento duplicado ignorado (reintento de Meta)');
    return false;
  }
  messengerQueue.push(event.psid, event, { flushImmediately: event.isPostback });
  return true;
}
