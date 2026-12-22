// Flujo adicional: seguimiento de consultas pendientes (LangGraph).
//
// Cumple la promesa del mensaje obligatorio "…la consultaré y te responderé en cuanto disponga de los datos":
//
//  START → load_question → save_answer → learn_answer → draft_message → deliver → sync_memory → END
//
//  - save_answer:   guarda la respuesta del equipo (MySQL).
//  - learn_answer:  la agrega a la base de conocimiento (MySQL + Milvus): la próxima vez el bot ya sabrá responderla.
//  - draft_message: el modelo redacta un mensaje cordial usando SOLO la respuesta del equipo.
//  - deliver:       se envía por el canal del cliente (Messenger respeta la ventana de 24 h).
//  - sync_memory:   se agrega el mensaje al thread de la conversación (checkpointer), para que el agente sepa que ya respondió.
import { AIMessage, HumanMessage, SystemMessage } from '@langchain/core/messages';
import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import { logger } from '../config/logger.js';
import { createFastModel } from '../infrastructure/openai/client.js';
import { knowledgeService } from '../services/knowledgeService.js';
import { notifyCustomer } from '../services/notifier.js';
import { customerRepository } from '../repositories/customerRepository.js';
import { pendingQuestionRepository } from '../repositories/misc.js';
import { conversationRepository } from '../repositories/conversationRepository.js';
import { NotFoundError, ConflictError } from '../shared/errors.js';
import { FOLLOWUP_PROMPT } from './prompts/auxiliaryPrompts.js';
import { messageText } from './guardrails.js';
import { getChatGraph } from './graph.js';

const replace = (d) => Annotation({ reducer: (_a, b) => b, default: () => d });

const FollowupState = Annotation.Root({
  questionId: replace(null),
  answer: replace(''),
  addToKnowledgeBase: replace(true),
  question: replace(null),
  customer: replace(null),
  faqId: replace(null),
  message: replace(''),
  delivery: replace(null),
});

async function loadQuestion(state) {
  const question = await pendingQuestionRepository.findById(state.questionId);
  if (!question) throw new NotFoundError(`No existe la consulta ${state.questionId}`);
  if (question.status === 'notificada') throw new ConflictError('La consulta ya fue respondida y notificada');
  const customer = await customerRepository.findById(question.customerId);
  return { question, customer };
}

async function saveAnswer(state) {
  await pendingQuestionRepository.markAnswered(state.questionId, { answer: state.answer });
  return {};
}

async function learnAnswer(state) {
  if (!state.addToKnowledgeBase) return {};
  const faqId = await knowledgeService.learn({ question: state.question.question, answer: state.answer });
  await pendingQuestionRepository.markAnswered(state.questionId, { answer: state.answer, faqId });
  return { faqId };
}

async function draftMessage(state) {
  const res = await createFastModel().invoke([
    new SystemMessage(FOLLOWUP_PROMPT),
    new HumanMessage(
      `Nombre del cliente: ${state.customer.fullName || state.customer.displayName || '(desconocido)'}\nConsulta original: "${state.question.question}"\nRespuesta del equipo: "${state.answer}"`,
    ),
  ]);
  return { message: messageText(res).trim() };
}

async function deliver(state) {
  const delivery = await notifyCustomer(state.customer, state.message, { kind: 'respuesta_consulta_pendiente' });
  if (delivery.delivered) await pendingQuestionRepository.markNotified(state.questionId);
  else await pendingQuestionRepository.markDeliveryFailed(state.questionId, delivery.reason);
  return { delivery };
}

/** Agrega el mensaje proactivo a la memoria de corto plazo del thread activo del cliente. */
async function syncMemory(state) {
  try {
    const conversation = await conversationRepository.findActiveByCustomer(state.customer.id);
    if (!conversation) return {};
    const graph = getChatGraph();
    const config = { configurable: { thread_id: conversation.threadId } };
    const snapshot = await graph.getState(config);
    const pendingInterrupt = snapshot.tasks?.some((t) => t.interrupts?.length > 0);
    if (snapshot.values?.messages?.length && !pendingInterrupt) {
      await graph.updateState(config, { messages: [new AIMessage(state.message)] }, 'compact_memory');
    }
  } catch (err) {
    logger.warn({ err: err.message }, 'No se pudo sincronizar el seguimiento con la memoria de la conversación');
  }
  return {};
}

export function buildFollowupGraph() {
  return new StateGraph(FollowupState)
    .addNode('load_question', loadQuestion)
    .addNode('save_answer', saveAnswer)
    .addNode('learn_answer', learnAnswer)
    .addNode('draft_message', draftMessage)
    .addNode('deliver', deliver)
    .addNode('sync_memory', syncMemory)
    .addEdge(START, 'load_question')
    .addEdge('load_question', 'save_answer')
    .addEdge('save_answer', 'learn_answer')
    .addEdge('learn_answer', 'draft_message')
    .addEdge('draft_message', 'deliver')
    .addEdge('deliver', 'sync_memory')
    .addEdge('sync_memory', END)
    .compile({ name: 'seguimiento_consultas_pendientes' });
}

let followup;
/** Responde una consulta pendiente y notifica al cliente. */
export async function answerPendingQuestion({ questionId, answer, addToKnowledgeBase = true }) {
  followup ??= buildFollowupGraph();
  const result = await followup.invoke({ questionId, answer, addToKnowledgeBase });
  return { questionId, faqId: result.faqId, message: result.message, delivery: result.delivery };
}
