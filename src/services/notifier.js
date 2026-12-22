// Mensajes proactivos (el negocio escribe primero): respuesta a consultas pendientes y cambios de estado de pedidos.
// Messenger solo permite mensajes estándar dentro de las 24 h posteriores al último mensaje del cliente.
import { messengerEnabled } from '../config/env.js';
import { logger } from '../config/logger.js';
import { conversationRepository } from '../repositories/conversationRepository.js';
import { messageRepository } from '../repositories/messageRepository.js';
import { deliverToMessenger } from '../channels/messenger/messengerChannel.js';

const WINDOW_MS = 24 * 3_600_000;

/**
 * @returns {Promise<{ delivered: boolean, channel: string, reason?: string, conversationId?: number }>}
 */
export async function notifyCustomer(customer, text, { kind = 'proactivo', components = [] } = {}) {
  const conversation = await conversationRepository.findActiveByCustomer(customer.id);
  let result;
  if (customer.channel === 'messenger') {
    const lastInbound = customer.lastInboundAt ? new Date(customer.lastInboundAt).getTime() : 0;
    if (!messengerEnabled) result = { delivered: false, channel: 'messenger', reason: 'Canal Messenger no configurado' };
    else if (Date.now() - lastInbound > WINDOW_MS) {
      result = { delivered: false, channel: 'messenger', reason: 'Fuera de la ventana de 24 h de Messenger (requiere etiqueta HUMAN_AGENT aprobada por Meta)' };
    } else {
      await deliverToMessenger(customer.externalId, { text, components });
      result = { delivered: true, channel: 'messenger' };
    }
  } else {
    // Canales sin envío push (API/demo web): el mensaje queda en el historial y la demo lo consulta periódicamente.
    result = { delivered: true, channel: customer.channel, reason: 'Disponible en el historial del canal' };
  }
  if (conversation) {
    await messageRepository.add({
      conversationId: conversation.id,
      direction: 'outbound',
      role: 'assistant',
      content: text,
      payload: { proactive: true, kind, delivered: result.delivered, components },
    });
    result.conversationId = conversation.id;
  }
  logger.info({ customerId: customer.id, kind, ...result }, 'Mensaje proactivo');
  return result;
}
