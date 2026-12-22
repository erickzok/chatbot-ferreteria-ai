# 3. Diseño de la API (Express.js)

## 3.1 Endpoints

| Método y ruta | Autenticación | Descripción |
|---|---|---|
| `GET /webhooks/messenger` | `hub.verify_token` | Verificación de la suscripción del webhook (Meta). |
| `POST /webhooks/messenger` | Firma `X-Hub-Signature-256` | Recepción de mensajes y botones de Messenger. Responde `200` de inmediato. |
| `POST /api/v1/chat` | `X-API-Key` (`CHAT_API_KEY`) | **API de chat independiente del canal**: recibe un mensaje (texto, imagen, audio o botón) y devuelve la respuesta. |
| `GET /api/v1/products` | — | Catálogo con precio y stock actuales. |
| `GET /api/v1/admin/orders?status=` | `X-API-Key` (`ADMIN_API_KEY`) | Lista de pedidos. |
| `GET /api/v1/admin/orders/:code` | Admin | Detalle de un pedido. |
| `PATCH /api/v1/admin/orders/:code/status` | Admin | Cambia el estado (al cancelar devuelve el stock) y notifica al cliente. |
| `GET /api/v1/admin/customers/:id` | Admin | Cliente con sus conversaciones y pedidos. |
| `GET /api/v1/admin/conversations/:id/messages` | Admin | Historial de una conversación. |
| `GET /api/v1/admin/conversations/:id/state` | Admin | Estado del grafo guardado por el checkpointer (memoria, pedido en curso, si espera confirmación). |
| `GET /api/v1/admin/pending-questions?status=` | Admin | Consultas que el bot no pudo responder. |
| `POST /api/v1/admin/pending-questions/:id/answer` | Admin | Responde una consulta: se aprende y se notifica al cliente (grafo de seguimiento). |
| `GET /api/v1/admin/faqs` · `POST /api/v1/admin/knowledge/reindex` | Admin | Base de conocimiento y reindexación en Milvus. |
| `GET /health` · `GET /health/ready` | — | Liveness y readiness (MySQL, Milvus, Messenger). |
| `GET /demo` · `POST /demo/chat` · `GET /demo/updates` | — (solo con `DEMO_ENABLED`) | Chat web de demostración con micrófono e imágenes. |

### Ejemplo: `POST /api/v1/chat`

```bash
# Texto
curl -X POST http://localhost:3000/api/v1/chat -H "X-API-Key: $CHAT_API_KEY" -H "Content-Type: application/json" \
  -d '{"user_id":"cliente-123","message":"quiero 3 bolsas de cemento y 2 brochas"}'

# Nota de voz o imagen (multipart)
curl -X POST http://localhost:3000/api/v1/chat -H "X-API-Key: $CHAT_API_KEY" \
  -F user_id=cliente-123 -F audio=@pedido.mp3
curl -X POST http://localhost:3000/api/v1/chat -H "X-API-Key: $CHAT_API_KEY" \
  -F user_id=cliente-123 -F "message=¿tienen todo esto?" -F image=@lista.jpg

# Botón (p. ej. confirmar el pedido)
curl -X POST http://localhost:3000/api/v1/chat -H "X-API-Key: $CHAT_API_KEY" -H "Content-Type: application/json" \
  -d '{"user_id":"cliente-123","payload":"CONFIRM_ORDER:ab12cd34"}'
```

```json
{
  "reply": {
    "text": "Este es el resumen de tu pedido: …",
    "components": [{ "type": "order_confirmation", "draftId": "ab12cd34", "total": 102.5 }],
    "audio": null
  },
  "customer_id": 12,
  "conversation_id": 31,
  "tools_used": ["preparar_pedido"]
}
```

Componentes posibles: `product_carousel`, `product_media`, `order_confirmation`, `receipt`, `share_phone`, `image`. En Messenger se dibujan como plantillas nativas: generic, media, button, receipt, respuesta rápida `user_phone_number` e imagen.

## 3.2 Manejo de errores

- **Jerarquía de errores** (`src/shared/errors.js`): `ValidationError` (400), `UnauthorizedError` (401), `ForbiddenError` (403), `NotFoundError` (404), `ConflictError` (409), `BusinessRuleError` (422), `ExternalServiceError` (502). El código lanza errores con significado de negocio; el **middleware central** los traduce a HTTP.
- **Formato uniforme:** `{ "error": { "code", "message", "details?", "requestId" } }`. En los 5xx no se exponen detalles internos; el `requestId` permite encontrar el log completo.
- **Express 5** propaga sola las excepciones de manejadores `async`: no hacen falta `try/catch` repetidos.
- **Validación previa** con zod de *body*, *query* y *params*. Errores de JSON mal formado (400) y de tamaño (413).
- **Servicios externos:**
  - OpenAI tiene reintentos con *backoff* (3) y tiempo máximo.
  - La Graph API reintenta errores transitorios (límites de tasa, 5xx).
  - Si falla el TTS se responde solo con texto.
  - Si falla un componente de Messenger, igual se envían los demás.
- **Dentro del agente:**
  - Las herramientas devuelven errores legibles para que el modelo los explique al cliente en lugar de inventar.
  - Si el stock cambió al confirmar, el pedido no se registra y el agente lo comunica.
  - Si el agente encadena demasiadas herramientas, un corte lo obliga a responder.
- **Hacia el cliente:** si algo falla en el turno, recibe un mensaje amable ("tuve un inconveniente técnico…") y el error queda registrado. Meta siempre recibe `200`, para evitar tormentas de reintentos.
- **Proceso:** manejadores de `unhandledRejection` y `uncaughtException`, y apagado ordenado con `SIGTERM`: deja de aceptar conexiones, termina los mensajes en curso y cierra los *pools*.

## 3.3 Estructura del código del bot (separación de responsabilidades)

| Responsabilidad | Módulo |
|---|---|
| Recibir y validar mensajes de Meta | `channels/messenger/webhookRouter.js`, `webhookParser.js` |
| Ordenar y agrupar por cliente | `shared/keyedQueue.js`, `channels/messenger/messengerChannel.js` |
| Orquestar un turno (independiente del canal) | `services/chatService.js` |
| Comprender audio, imagen y botones | `services/inputUnderstanding.js`, `infrastructure/openai/media.js` |
| Decidir y conversar (LangGraph) | `agent/graph.js`, `agent/nodes.js`, `agent/tools/`, `agent/prompts/` |
| Reglas fijas del examen | `agent/guardrails.js`, `config/business.js` |
| Interactuar con MySQL | `repositories/*`, `services/orderService.js`, `infrastructure/mysql/*` |
| Interactuar con Milvus | `infrastructure/milvus/*`, `services/knowledgeService.js`, `services/catalogService.js` |
| Enviar mensajes a Meta | `channels/messenger/renderer.js` (plantillas) y `graphApi.js` (Send API, adjuntos) |
| Mensajes proactivos | `services/notifier.js`, `agent/followupGraph.js` |

## 3.4 Manejo del contexto de la conversación

El contexto de cada cliente se gestiona en tres capas (detalle en [04-agente-memoria-prompting.md](04-agente-memoria-prompting.md)):

1. **Corto plazo (checkpointer).** Todo el estado del grafo por conversación se guarda en MySQL (`MySQLSaver`) con `thread_id = canal:PSID:cConversación`. Incluye mensajes, resumen, datos recolectados, pedido en borrador y la pausa de confirmación. Cada turno continúa exactamente donde quedó el anterior, aunque el servidor se reinicie.
2. **Compactación.** Cuando el historial supera 24 mensajes, se resumen los antiguos con un modelo rápido y se eliminan del estado (`RemoveMessage`), conservando los últimos turnos completos. El costo y la latencia quedan acotados.
3. **Largo plazo (Store).** Los datos duraderos del cliente se extraen en segundo plano y se guardan en el `MySQLStore`, indexado en Milvus (p. ej. "la obra está en Carabayllo"). Al abrir una conversación nueva se inyectan junto con el resumen de la conversación anterior. Los datos de contacto viven en `customers` y se ofrecen para no pedirlos otra vez.

Además, el contexto dinámico del prompt se arma en cada turno con la hora de Lima, el estado de la tienda, el próximo horario hábil y el pedido en curso.
