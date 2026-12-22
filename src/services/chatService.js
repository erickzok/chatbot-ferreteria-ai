// Orquestador de un turno de conversación, independiente del canal (Messenger, API, demo web).
//
//  1. Identifica al cliente y su conversación activa (thread del checkpointer).
//  2. Si el grafo quedó pausado esperando la confirmación de un pedido → lo REANUDA con Command({ resume }).
//     Si no → inicia un turno nuevo.
//  3. Transmite la ejecución (streamMode "updates") y entrega la respuesta apenas está lista (onResponse),
//     mientras los pasos finales (compactación de memoria) continúan.
//  4. Persiste el historial legible y lanza la extracción de memorias de largo plazo en segundo plano.
import { Command } from '@langchain/langgraph';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { PHRASES } from '../config/business.js';
import { getChatGraph } from '../agent/graph.js';
import { customerRepository } from '../repositories/customerRepository.js';
import { conversationRepository } from '../repositories/conversationRepository.js';
import { messageRepository } from '../repositories/messageRepository.js';
import { getPool } from '../infrastructure/mysql/pool.js';
import { memoryService } from './memoryService.js';

const CONTENT_TYPES = { audio: 'audio', image: 'image', button: 'postback', text: 'text' };

async function hasReceivedReplies(customerId) {
  const [rows] = await getPool().execute(
    `SELECT 1 FROM messages m JOIN conversations c ON c.id = m.conversation_id
     WHERE c.customer_id = ? AND m.direction = 'outbound' LIMIT 1`,
    [customerId],
  );
  return rows.length > 0;
}

/** Quita rutas internas del servidor antes de guardar/exponer componentes. */
export function publicComponents(components = []) {
  return components.map(({ absPath, ...c }) => c);
}

/**
 * @param {{ channel: string, externalId: string, displayName?: string|null, text?: string, payload?: string|null,
 *           attachments?: Array<object>, externalMessageId?: string|null }} message
 * @param {{ onResponse?: (response: object) => Promise<void>|void }} [hooks]
 */
export async function handleIncomingMessage(message, { onResponse } = {}) {
  const started = Date.now();
  const { channel, externalId, displayName = null, text = '', payload = null, attachments = [], externalMessageId = null } = message;
  let delivered = false;
  const deliver = async (response) => {
    if (delivered || !onResponse) return;
    delivered = true;
    await onResponse(response);
  };

  const { customer, isNew } = await customerRepository.findOrCreate(channel, externalId, displayName);
  const isFirstContact = isNew || !(await hasReceivedReplies(customer.id));
  const { conversation, isNewConversation, previousSummary } = await conversationRepository.getOrOpen(customer, env.CONVERSATION_IDLE_HOURS);
  const log = logger.child({ customerId: customer.id, conversationId: conversation.id, channel });

  const graph = getChatGraph();
  const config = { configurable: { thread_id: conversation.threadId }, recursionLimit: 60 };
  const rawInput = { text, payload, attachments };

  let response = null;
  try {
    const snapshot = await graph.getState(config);
    const resuming = snapshot.tasks?.some((t) => t.interrupts?.length > 0);
    const graphInput = resuming
      ? new Command({ resume: rawInput })
      : {
          input: rawInput,
          customer: {
            id: customer.id,
            channel: customer.channel,
            externalId: customer.externalId,
            displayName: customer.displayName,
            fullName: customer.fullName,
            phone: customer.phone,
            address: customer.address,
            preferredReplyFormat: customer.preferredReplyFormat,
            isFirstContact,
          },
          conversationId: conversation.id,
          ...(isNewConversation ? { previousSummary } : {}),
          components: null,
          response: null,
          turnText: null,
          inputMedia: null,
          orderNote: null,
          awaitingConfirmation: false,
        };
    log.info({ resuming, isFirstContact }, 'Procesando mensaje');

    for await (const chunk of await graph.stream(graphInput, { ...config, streamMode: 'updates' })) {
      const ready = chunk.finalize_output?.response;
      if (ready) {
        response = ready;
        await deliver(response).catch((err) => log.error({ err: err.message }, 'Error al entregar la respuesta al canal'));
      }
    }
    if (!response) throw new Error('El grafo terminó sin respuesta');
  } catch (err) {
    log.error({ err: err.message, stack: err.stack }, 'Error procesando el mensaje');
    response = { text: PHRASES.technicalError, components: [], audio: null, error: true };
    await deliver(response).catch(() => {});
  }

  // Persistencia del historial legible (no bloquea la respuesta, que ya se entregó).
  try {
    const values = (await graph.getState(config)).values ?? {};
    const source = values.inputMedia?.source ?? 'text';
    await messageRepository.add({
      conversationId: conversation.id,
      direction: 'inbound',
      role: 'user',
      contentType: CONTENT_TYPES[source] ?? 'text',
      content: values.turnText ?? text,
      mediaUrl: values.inputMedia?.storedFile ?? null,
      payload: { payload, attachments: attachments.map((a) => ({ type: a.type, mimeType: a.mimeType })) },
      externalId: externalMessageId,
    });
    await messageRepository.add({
      conversationId: conversation.id,
      direction: 'outbound',
      role: 'assistant',
      contentType: response.audio ? 'mixed' : 'text',
      content: response.text,
      mediaUrl: response.audio?.relativeUrl ?? null,
      payload: { components: publicComponents(response.components), toolsUsed: response.toolsUsed ?? [], latencyMs: Date.now() - started },
    });
    await conversationRepository.touch(conversation.id);
    if (!response.error) {
      memoryService.extractInBackground({ customerId: customer.id, userText: values.turnText, assistantText: response.text });
    }
  } catch (err) {
    log.error({ err: err.message }, 'No se pudo guardar el historial del turno');
  }

  log.info({ ms: Date.now() - started, tools: response.toolsUsed }, 'Mensaje respondido');
  return { response: { ...response, components: publicComponents(response.components) }, customerId: customer.id, conversationId: conversation.id };
}
