// Nodos del grafo principal. Cada nodo recibe el estado y devuelve una actualización parcial (o un Command).
import { AIMessage, HumanMessage, RemoveMessage, SystemMessage } from '@langchain/core/messages';
import { Command, interrupt } from '@langchain/langgraph';
import { z } from 'zod';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { BUSINESS } from '../config/business.js';
import { createAgentModel, createFastModel } from '../infrastructure/openai/client.js';
import { synthesizeSpeech } from '../infrastructure/openai/media.js';
import { saveMedia } from '../infrastructure/storage/mediaStore.js';
import { understandInput } from '../services/inputUnderstanding.js';
import { orderService } from '../services/orderService.js';
import { conversationRepository } from '../repositories/conversationRepository.js';
import { getBusinessStatus } from '../shared/time.js';
import { formatPEN, toSpeechText } from '../shared/text.js';
import { BusinessRuleError } from '../shared/errors.js';
import { buildSystemPrompt } from './prompts/systemPrompt.js';
import { CONFIRMATION_CLASSIFIER_PROMPT, SUMMARY_PROMPT } from './prompts/auxiliaryPrompts.js';
import { applyGuardrails, lastAssistantText, messageText, toolsUsedThisTurn, unverifiedAmounts } from './guardrails.js';
import { getStore, memoryNamespace, MEMORY_MIN_SCORE } from './persistence/index.js';

const typeOf = (m) => m.getType?.() ?? m._getType?.();

/** Mensajes del asistente desde el último mensaje del cliente (para cortar bucles de herramientas). */
function stepsThisTurn(messages) {
  let n = 0;
  for (let i = messages.length - 1; i >= 0 && typeOf(messages[i]) !== 'human'; i -= 1) if (typeOf(messages[i]) === 'ai') n += 1;
  return n;
}

const replyFormatFor = (understood, customer) => (understood.hasAudio || customer?.preferredReplyFormat === 'audio' ? 'audio' : 'text');

// ───────────────────────────── Entrada y memoria ─────────────────────────────

/** Normaliza la entrada multimodal (transcribe audio, describe imagen, traduce botones) en un HumanMessage. */
export async function prepareInput(state) {
  const understood = await understandInput(state.input ?? {});
  return {
    messages: [new HumanMessage(understood.text)],
    turnText: understood.text,
    inputMedia: understood.media ? { ...understood.media, source: understood.source } : { source: understood.source },
    replyFormat: replyFormatFor(understood, state.customer),
  };
}

/**
 * Recupera la memoria de largo plazo del cliente desde el Store:
 * con pocas memorias se cargan todas (más completo); con muchas, solo las más afines al mensaje (búsqueda en Milvus).
 */
export async function loadMemory(state) {
  try {
    const store = getStore();
    const ns = memoryNamespace(state.customer.id);
    const recent = await store.search(ns, { limit: 9 });
    if (recent.length <= 8) return { memories: recent.map((i) => i.value.text) };
    const relevant = await store.search(ns, { query: state.turnText, limit: 5 });
    return { memories: relevant.filter((i) => (i.score ?? 1) >= MEMORY_MIN_SCORE).map((i) => i.value.text) };
  } catch (err) {
    logger.warn({ err: err.message }, 'No se pudo cargar la memoria de largo plazo');
    return { memories: [] };
  }
}

// ───────────────────────────── Agente ─────────────────────────────

export function createAgentNode(tools) {
  const model = createAgentModel();
  const withTools = model.bindTools(tools);
  return async function agent(state, config) {
    const system = buildSystemPrompt({
      status: getBusinessStatus(),
      customer: state.customer,
      channel: state.customer?.channel,
      replyFormat: state.replyFormat,
      summary: state.summary,
      previousSummary: state.previousSummary,
      memories: state.memories,
      draftOrder: state.draftOrder,
      lastOrder: state.lastOrder,
      orderNote: state.orderNote,
    });
    // Corte de seguridad: si el agente encadena demasiadas herramientas, se le pide responder sin ellas.
    const exceeded = stepsThisTurn(state.messages) >= env.AGENT_MAX_ITERATIONS;
    const runnable = exceeded ? model : withTools;
    const extra = exceeded ? [new SystemMessage('Ya consultaste suficiente. Responde ahora al cliente con la información obtenida.')] : [];
    const response = await runnable.invoke([new SystemMessage(system), ...state.messages, ...extra], config);
    return { messages: [response] };
  };
}

export function routeAfterAgent(state) {
  const last = state.messages.at(-1);
  return last?.tool_calls?.length ? 'tools' : 'guardrails';
}

export function routeAfterTools(state) {
  return state.awaitingConfirmation ? 'present_confirmation' : 'agent';
}

// ───────────────────────────── Pedido (human-in-the-loop) ─────────────────────────────

/** Resumen determinista (precios exactos, sin redacción del modelo) + botones de confirmación. */
export function presentConfirmation(state) {
  const d = state.draftOrder;
  const lines = d.items.map((i) => `• ${i.quantity} ${i.unitLabel} de ${i.name} × ${formatPEN(i.unitPrice)} = ${formatPEN(i.subtotal)}`);
  const text = [
    'Este es el resumen de tu pedido:',
    ...lines,
    `Total: ${formatPEN(d.total)}`,
    '',
    'Datos de entrega:',
    `• Nombre: ${d.customerName}`,
    `• Celular: ${d.phone}`,
    `• Dirección: ${d.address}`,
    '',
    '¿Confirmas el pedido? Puedes responder "sí" o decirme qué deseas cambiar.',
  ].join('\n');
  return { messages: [new AIMessage(text)], components: [{ type: 'order_confirmation', draftId: d.id, total: d.total }] };
}

const confirmationSchema = z.object({
  decision: z.enum(['confirmar', 'cancelar', 'modificar', 'otro']),
  motivo: z.string().describe('Justificación breve'),
});

async function classifyConfirmation(text, draft) {
  const classifier = createFastModel().withStructuredOutput(confirmationSchema, { name: 'clasificar_confirmacion' });
  const resumen = draft.items.map((i) => `${i.quantity} ${i.unitLabel} de ${i.name}`).join(', ');
  const result = await classifier.invoke([
    new SystemMessage(CONFIRMATION_CLASSIFIER_PROMPT),
    new HumanMessage(`Pedido mostrado: ${resumen}. Total ${formatPEN(draft.total)}.\nRespuesta del cliente: "${text}"`),
  ]);
  return result.decision;
}

/**
 * Pausa el grafo con interrupt() hasta que el cliente responda al resumen. El estado queda guardado en el
 * checkpointer (MySQL): la confirmación puede llegar minutos u horas después, incluso tras reiniciar el servidor.
 */
export async function awaitConfirmation(state) {
  const draft = state.draftOrder;
  const reply = interrupt({ type: 'order_confirmation', draftId: draft.id, total: draft.total });

  // ── Reanudación: llega el siguiente mensaje del cliente ──
  const understood = await understandInput(reply ?? {});
  const [payloadType, payloadDraft] = String(reply?.payload ?? '').split(':');
  let decision;
  if (payloadType === 'CONFIRM_ORDER' && payloadDraft === draft.id) decision = 'confirmar';
  else if (payloadType === 'CANCEL_ORDER' && payloadDraft === draft.id) decision = 'cancelar';
  else if (payloadType === 'MODIFY_ORDER' && payloadDraft === draft.id) decision = 'modificar';
  else decision = await classifyConfirmation(understood.text, draft);
  logger.info({ draftId: draft.id, decision }, 'Respuesta a la confirmación del pedido');

  const turn = {
    messages: [new HumanMessage(understood.text)],
    turnText: understood.text,
    inputMedia: understood.media ? { ...understood.media, source: understood.source } : { source: understood.source },
    replyFormat: replyFormatFor(understood, state.customer),
    components: null,
    response: null,
    awaitingConfirmation: false,
    orderNote: null,
  };
  if (decision === 'confirmar') return new Command({ goto: 'register_order', update: turn });
  const status = decision === 'cancelar' ? 'cancelled' : 'editing';
  return new Command({ goto: 'agent', update: { ...turn, draftOrder: { ...draft, status } } });
}

/** Registra el pedido confirmado en MySQL (transacción) y responde con el recibo. */
export async function registerOrder(state) {
  const d = state.draftOrder;
  const c = state.customer;
  try {
    const { order } = await orderService.createOrder({
      customer: c,
      conversationId: state.conversationId,
      channel: c.channel,
      draftId: d.id,
      customerName: d.customerName,
      phone: d.phone,
      address: d.address,
      items: d.items,
    });
    const status = getBusinessStatus();
    const when = status.isOpen
      ? 'Lo estaremos atendiendo a la brevedad.'
      : `Como en este momento estamos fuera del horario de atención, será atendido el ${status.nextOpening.replace(/\.$/, '')}.`;
    const firstName = d.customerName.split(' ')[0];
    const text = `¡Listo, ${firstName}! Tu pedido ${order.code} quedó registrado por un total de ${formatPEN(order.total)}. ${when}\nPuedes pagar por ${BUSINESS.paymentMethods.slice(0, -1).join(', ')} o ${BUSINESS.paymentMethods.at(-1)}. ¿Te ayudo con algo más?`;
    return new Command({
      goto: 'guardrails',
      update: {
        messages: [new AIMessage(text)],
        lastOrder: { code: order.code, total: order.total, status: order.status },
        draftOrder: { ...d, status: 'confirmed' },
        customer: { ...c, fullName: d.customerName, phone: d.phone, address: d.address },
        components: [{ type: 'receipt', order }],
      },
    });
  } catch (err) {
    logger.warn({ err: err.message, details: err.details }, 'No se pudo registrar el pedido confirmado');
    const shortages = err.details?.shortages?.map((s) => `${s.name}: pidió ${s.requested}, hay ${s.available}`).join('; ');
    const orderNote =
      err instanceof BusinessRuleError
        ? `Al confirmar, el pedido NO se registró: ${err.message}${shortages ? ` (${shortages})` : ''}. Explícale al cliente y ayúdalo a ajustar el pedido.`
        : 'Al confirmar, el pedido NO se registró por un problema técnico. Pide disculpas y ofrece intentarlo nuevamente.';
    return new Command({ goto: 'agent', update: { orderNote, draftOrder: { ...d, status: 'editing' } } });
  }
}

// ───────────────────────────── Salida ─────────────────────────────

/** Aplica las reglas fijas a la respuesta final y arma la respuesta del turno. */
export function guardrails(state) {
  const used = toolsUsedThisTurn(state.messages);
  const raw = lastAssistantText(state.messages);
  const text = applyGuardrails(raw, {
    isFirstContact: Boolean(state.customer?.isFirstContact),
    askedPendingQuestion: used.includes('registrar_consulta_pendiente'),
  });
  // Auditoría anti-alucinación: montos citados que no salen de precios/subtotales/totales verificados.
  const allowed = [
    ...(state.draftOrder?.items ?? []).flatMap((i) => [i.unitPrice, i.subtotal]),
    state.draftOrder?.total,
    state.lastOrder?.total,
    ...state.messages.filter((m) => typeOf(m) === 'tool').flatMap((m) => [...messageText(m).matchAll(/"(?:precio|precio_unitario|subtotal|total|total_disponible)":\s*([\d.]+)/g)].map((x) => x[1])),
  ].filter((v) => v !== undefined && v !== null);
  const suspicious = unverifiedAmounts(text, allowed);
  if (suspicious.length) logger.warn({ suspicious }, 'Montos no verificados en la respuesta del agente');

  return {
    response: { text, components: state.components ?? [], audio: null, toolsUsed: used },
    customer: state.customer ? { ...state.customer, isFirstContact: false } : state.customer,
  };
}

/** Si corresponde, sintetiza la respuesta como nota de voz (TTS). */
export async function finalizeOutput(state) {
  const response = { ...state.response };
  if (state.replyFormat === 'audio' && response.text) {
    try {
      const mp3 = await synthesizeSpeech(toSpeechText(response.text));
      const saved = await saveMedia(mp3, { ext: 'mp3', prefix: 'voz', mimeType: 'audio/mpeg' });
      response.audio = { url: saved.url, relativeUrl: saved.relativeUrl, absPath: saved.absPath, fileName: saved.fileName, mimeType: 'audio/mpeg' };
    } catch (err) {
      logger.warn({ err: err.message }, 'No se pudo generar la nota de voz; se responde solo con texto');
    }
  }
  return { response };
}

export function routeAfterOutput(state) {
  return state.awaitingConfirmation ? 'await_confirmation' : 'compact_memory';
}

/**
 * Compacta la memoria de corto plazo: cuando el historial supera el umbral, resume los mensajes antiguos
 * y los elimina del estado (RemoveMessage), conservando los últimos turnos completos.
 */
export async function compactMemory(state) {
  const messages = state.messages;
  if (messages.length <= env.HISTORY_SUMMARY_TRIGGER) return {};
  let cut = messages.length - env.HISTORY_KEEP_LAST;
  while (cut < messages.length && typeOf(messages[cut]) !== 'human') cut += 1; // no cortar un turno a la mitad
  if (cut >= messages.length || cut <= 0) return {};
  const old = messages.slice(0, cut);
  const transcript = old
    .map((m) => {
      const t = typeOf(m);
      if (t === 'tool') return `Herramienta (${m.name}): ${messageText(m).slice(0, 400)}`;
      if (t === 'ai') return `Asistente: ${messageText(m) || `[usó ${(m.tool_calls ?? []).map((c) => c.name).join(', ')}]`}`;
      return `Cliente: ${messageText(m)}`;
    })
    .join('\n');
  try {
    const res = await createFastModel().invoke([
      new SystemMessage(SUMMARY_PROMPT),
      new HumanMessage(`Resumen anterior: ${state.summary || '(ninguno)'}\n\nConversación a resumir:\n${transcript}`),
    ]);
    const summary = messageText(res).trim();
    if (state.conversationId) await conversationRepository.updateSummary(state.conversationId, summary);
    logger.info({ removed: old.length, kept: messages.length - old.length }, 'Memoria de corto plazo compactada');
    return { summary, messages: old.filter((m) => m.id).map((m) => new RemoveMessage({ id: m.id })) };
  } catch (err) {
    logger.warn({ err: err.message }, 'No se pudo compactar el historial');
    return {};
  }
}
