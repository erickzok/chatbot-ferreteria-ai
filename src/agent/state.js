// Estado del grafo. Todo lo que está aquí se persiste en el checkpointer (MySQL) por conversación.
//
//  Persistente entre turnos: messages, summary, customer, draftOrder, lastOrder, memories…
//  Por turno (se reinicia al comenzar cada mensaje): input, turnText, inputMedia, components, response, replyFormat…
import { Annotation, MessagesAnnotation } from '@langchain/langgraph';

const replace = (defaultValue) => Annotation({ reducer: (_prev, next) => next, default: () => defaultValue });

/** Lista que acumula durante el turno; enviar `null` la vacía (reinicio al empezar un turno). */
const appendable = () =>
  Annotation({ reducer: (prev, next) => (next === null ? [] : [...(prev ?? []), ...next]), default: () => [] });

export const AgentState = Annotation.Root({
  // Historial de mensajes (Human/AI/Tool). Admite RemoveMessage para compactar la memoria.
  ...MessagesAnnotation.spec,

  // ---- Memoria y contexto persistente ----
  summary: replace(''), // resumen de los mensajes antiguos ya compactados
  previousSummary: replace(null), // resumen de la conversación anterior del cliente (continuidad entre sesiones)
  memories: replace([]), // memorias de largo plazo recuperadas del Store para este turno
  customer: replace(null), // { id, channel, externalId, displayName, fullName, phone, address, preferredReplyFormat, isFirstContact }
  conversationId: replace(null),

  // ---- Flujo de pedido (human-in-the-loop) ----
  draftOrder: replace(null), // borrador pendiente de confirmación
  awaitingConfirmation: replace(false), // true → el grafo se pausará con interrupt() hasta que el cliente responda
  lastOrder: replace(null), // último pedido registrado en esta conversación
  orderNote: replace(null), // aviso interno para el agente (p. ej. el stock cambió al confirmar)

  // ---- Datos del turno actual ----
  input: replace(null), // entrada cruda normalizada por el canal: { text, attachments, payload }
  turnText: replace(null), // texto final del cliente en este turno (incluye transcripción/descripción)
  inputMedia: replace(null), // { kind, transcript, imageAnalysis, storedFile }
  replyFormat: replace('text'), // 'text' | 'audio'
  components: appendable(), // componentes enriquecidos (carrusel, botones, recibo…) agregados por herramientas/nodos
  response: replace(null), // respuesta final del turno { text, components, audio }
});
