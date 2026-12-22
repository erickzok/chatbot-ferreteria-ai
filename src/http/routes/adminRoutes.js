// API de administración (requiere X-API-Key = ADMIN_API_KEY):
// pedidos, historial de conversaciones, consultas pendientes (flujo de seguimiento) y reindexación.
import { Router } from 'express';
import { z } from 'zod';
import { orderService, ORDER_STATUSES } from '../../services/orderService.js';
import { conversationRepository } from '../../repositories/conversationRepository.js';
import { messageRepository } from '../../repositories/messageRepository.js';
import { customerRepository } from '../../repositories/customerRepository.js';
import { pendingQuestionRepository, faqRepository } from '../../repositories/misc.js';
import { productRepository } from '../../repositories/productRepository.js';
import { knowledgeService } from '../../services/knowledgeService.js';
import { catalogService } from '../../services/catalogService.js';
import { notifyCustomer } from '../../services/notifier.js';
import { answerPendingQuestion } from '../../agent/followupGraph.js';
import { getChatGraph } from '../../agent/graph.js';
import { NotFoundError } from '../../shared/errors.js';
import { formatPEN } from '../../shared/text.js';
import { validate } from '../middlewares.js';

export const adminRouter = Router();
const idParam = z.object({ id: z.coerce.number().int().positive() });

// ── Pedidos ──
adminRouter.get('/orders', validate({ query: z.object({ status: z.enum(ORDER_STATUSES).optional(), limit: z.coerce.number().int().min(1).max(200).default(50) }) }), async (req, res) => {
  res.json({ data: await orderService.list(req.validatedQuery) });
});

adminRouter.get('/orders/:code', async (req, res) => {
  res.json({ data: await orderService.findByCode(req.params.code) });
});

const STATUS_TEXT = { confirmado: 'fue confirmado', en_camino: 'está en camino', entregado: 'fue entregado', cancelado: 'fue cancelado' };

adminRouter.patch(
  '/orders/:code/status',
  validate({ body: z.object({ status: z.enum(ORDER_STATUSES), notify_customer: z.boolean().default(true) }) }),
  async (req, res) => {
    const order = await orderService.updateStatus(req.params.code, req.body.status);
    let notification = null;
    if (req.body.notify_customer && STATUS_TEXT[order.status]) {
      const customer = await customerRepository.findById(order.customerId);
      notification = await notifyCustomer(customer, `Hola, ${order.customerName.split(' ')[0]}. Te informamos que tu pedido ${order.code} por ${formatPEN(order.total)} ${STATUS_TEXT[order.status]}. ¿Te ayudo con algo más?`, { kind: 'estado_pedido' });
    }
    res.json({ data: order, notification });
  },
);

// ── Clientes y conversaciones ──
adminRouter.get('/customers/:id', validate({ params: idParam }), async (req, res) => {
  const customer = await customerRepository.findById(req.params.id);
  if (!customer) throw new NotFoundError('Cliente no encontrado');
  res.json({ data: { ...customer, conversations: await conversationRepository.listByCustomer(customer.id), orders: await orderService.listByCustomer(customer.id, { limit: 20 }) } });
});

adminRouter.get('/conversations/:id/messages', validate({ params: idParam }), async (req, res) => {
  const conversation = await conversationRepository.findById(req.params.id);
  if (!conversation) throw new NotFoundError('Conversación no encontrada');
  res.json({ data: { conversation, messages: await messageRepository.listByConversation(conversation.id) } });
});

/** Estado del grafo (memoria de corto plazo) guardado por el checkpointer para la conversación. */
adminRouter.get('/conversations/:id/state', validate({ params: idParam }), async (req, res) => {
  const conversation = await conversationRepository.findById(req.params.id);
  if (!conversation) throw new NotFoundError('Conversación no encontrada');
  const snapshot = await getChatGraph().getState({ configurable: { thread_id: conversation.threadId } });
  const v = snapshot.values ?? {};
  res.json({
    data: {
      thread_id: conversation.threadId,
      checkpoint_id: snapshot.config?.configurable?.checkpoint_id ?? null,
      next: snapshot.next,
      waiting_for_confirmation: snapshot.tasks?.some((t) => t.interrupts?.length > 0) ?? false,
      messages_in_memory: v.messages?.length ?? 0,
      summary: v.summary ?? '',
      draft_order: v.draftOrder ?? null,
      last_order: v.lastOrder ?? null,
      memories: v.memories ?? [],
    },
  });
});

// ── Consultas pendientes (flujo de seguimiento) ──
adminRouter.get('/pending-questions', validate({ query: z.object({ status: z.enum(['pendiente', 'respondida', 'notificada', 'no_entregada']).optional() }) }), async (req, res) => {
  res.json({ data: await pendingQuestionRepository.list(req.validatedQuery) });
});

adminRouter.post(
  '/pending-questions/:id/answer',
  validate({ params: idParam, body: z.object({ answer: z.string().trim().min(3).max(2000), add_to_knowledge_base: z.boolean().default(true) }) }),
  async (req, res) => {
    const result = await answerPendingQuestion({ questionId: req.params.id, answer: req.body.answer, addToKnowledgeBase: req.body.add_to_knowledge_base });
    res.json({ data: result });
  },
);

// ── Base de conocimiento y catálogo ──
adminRouter.get('/faqs', async (_req, res) => res.json({ data: await faqRepository.listAll() }));

adminRouter.post('/knowledge/reindex', async (_req, res) => {
  const [products, faqs] = await Promise.all([productRepository.listActive(), faqRepository.listAll()]);
  res.json({ data: { products: await catalogService.index(products), faqs: await knowledgeService.index(faqs) } });
});
