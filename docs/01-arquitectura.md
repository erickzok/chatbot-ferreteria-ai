# 1. Diseño de arquitectura

## 1.1 Diagrama de componentes

![Diagrama de componentes](diagramas/01-componentes.png)

| Componente | Responsabilidad | Tecnología |
|---|---|---|
| **Webhook de Messenger** | Recibe eventos de Meta, valida la firma `X-Hub-Signature-256`, responde `200` de inmediato y deduplica por `mid`. | Express 5 |
| **Cola por cliente** | Procesa en serie los mensajes de cada cliente (nunca dos turnos a la vez sobre el mismo *thread*) y agrupa mensajes enviados seguidos. | `KeyedQueue` (en memoria; reemplazable por BullMQ/SQS FIFO) |
| **chatService** | Orquesta un turno independiente del canal: identifica cliente y conversación, decide si inicia un turno o **reanuda** un grafo pausado, entrega la respuesta y guarda el historial. | Node.js |
| **Grafo principal (LangGraph)** | Agente autónomo con 12 herramientas, confirmación de pedidos con `interrupt()`, guardas deterministas, salida multimodal y compactación de memoria. | LangGraph.js 1.8 |
| **Grafo de seguimiento** | Flujo adicional: responde consultas pendientes, las aprende en la base de conocimiento y notifica al cliente. | LangGraph.js |
| **Renderers por canal** | Traducen la respuesta neutra `{texto, componentes, audio}` a plantillas nativas de Messenger, JSON de la API o HTML de la demo. | — |
| **OpenAI** | Razonamiento y decisión de herramientas (`gpt-5.4-mini`, API de Responses), visión, transcripción (`gpt-4o-mini-transcribe`), voz (`gpt-4o-mini-tts`), embeddings (`text-embedding-3-small`). | SDK `openai` + `@langchain/openai` |
| **MySQL 8.4** | Fuente de verdad transaccional: clientes, conversaciones, historial, catálogo, pedidos, FAQ, consultas pendientes **y la persistencia de LangGraph** (checkpointer y store). | `mysql2` |
| **Milvus 3.0** | Base vectorial: FAQ, catálogo y memorias de clientes. Búsqueda **híbrida** (vectores densos + BM25 en español). | `@zilliz/milvus2-sdk-node` |

## 1.2 Flujo de comunicación (de punta a punta)

![Flujo de un mensaje](diagramas/02-flujo-mensaje.png)

1. **Recepción.** Meta envía el evento a `POST /webhooks/messenger`. Se valida la firma HMAC-SHA256 sobre el cuerpo crudo con el *App Secret* y se responde `200 EVENT_RECEIVED` **antes** de procesar (Meta reintenta si tarda).
2. **Idempotencia.** El `mid` se registra en `processed_events` (`INSERT IGNORE`): un reintento de Meta no genera una segunda respuesta.
3. **Encolado.** El evento entra a la cola del PSID. Si el cliente envía varios mensajes en ~1,2 s se agrupan en un solo turno; los botones se procesan de inmediato. Se envían `mark_seen` y `typing_on`.
4. **Contexto.** `chatService` obtiene o crea el cliente (`customers`) y la conversación activa (`conversations`, con su `thread_id`). Si la anterior lleva más de 24 h inactiva, abre otra y trae el resumen previo.
5. **¿Reanudar o iniciar?** Consulta el estado del *thread* en el checkpointer: si el grafo quedó pausado esperando la confirmación de un pedido, lo reanuda con `Command({ resume })`; si no, inicia un turno nuevo.
6. **Comprensión multimodal** (`prepare_input`). Audio → transcripción; imagen → análisis estructurado (tipo, descripción, texto visible, productos); botón → intención en lenguaje natural.
7. **Memoria** (`load_memory`). Recupera recuerdos de largo plazo del cliente desde el Store (MySQL + índice en Milvus).
8. **Decisión autónoma** (`agent` ⇄ `tools`). El modelo recibe el prompt del sistema con el contexto dinámico (hora de Lima, estado de la tienda, datos del cliente, pedido en curso) y **decide por sí mismo** si necesita información externa: busca en la base de conocimiento, busca productos, verifica stock, muestra un carrusel, prepara un pedido… Puede encadenar o paralelizar herramientas.
9. **Pedido** (*human-in-the-loop*). Con productos, cantidades y datos completos, `preparar_pedido` valida todo y el grafo muestra un resumen **determinista** con botones; luego se **pausa** con `interrupt()`. El estado queda en MySQL: la confirmación puede llegar horas después o tras reiniciar el servidor. Al confirmar, `register_order` registra todo en una transacción.
10. **Guardas** (`guardrails`). Se garantiza en código el saludo exacto del primer contacto y la frase exacta de "sin información", se limpia el markdown y se auditan montos no verificados.
11. **Salida** (`finalize_output`). Si el cliente habló por audio o lo pidió, se sintetiza una nota de voz.
12. **Envío.** El renderer de Messenger envía texto (partido en bloques de ≤ 2000 caracteres), carrusel, botones, recibo, fotos o audio mediante la Send API.
13. **Cierre.** Se guarda el historial legible en `messages`. En segundo plano se extraen recuerdos de largo plazo y, si el historial creció, se resume y poda (`compact_memory`).

## 1.3 Estructura de carpetas

```
src/
├── server.js                 # arranque y apagado ordenado
├── app.js                    # fábrica de Express (testeable con supertest)
├── config/                   # entorno validado (zod), logger, reglas de negocio (horario, feriados, frases)
├── agent/                    # TODO lo de LangGraph
│   ├── graph.js              # grafo principal
│   ├── followupGraph.js      # grafo de seguimiento de consultas pendientes
│   ├── state.js              # estado del grafo (qué persiste y qué es por turno)
│   ├── nodes.js              # nodos (entrada, agente, confirmación, guardas, salida, compactación)
│   ├── guardrails.js         # reglas deterministas (funciones puras)
│   ├── tools/                # herramientas del agente
│   ├── prompts/              # prompt del sistema y prompts auxiliares
│   └── persistence/          # MySQLSaver (checkpointer) y MySQLStore (memoria de largo plazo)
├── channels/messenger/       # webhook, firma, parser, renderer de plantillas, cliente Graph API, cola
├── http/                     # middlewares y rutas REST (chat, admin, públicas, demo)
├── services/                 # casos de uso: chat, pedidos, catálogo, conocimiento, memoria, multimedia, notificaciones
├── repositories/             # acceso a MySQL (SQL parametrizado)
├── infrastructure/           # clientes externos: MySQL (pool, migraciones), Milvus, OpenAI, almacenamiento
├── shared/                   # errores, texto, fechas, cola por clave
└── data/catalog.js           # catálogo y FAQ del enunciado (semilla)
scripts/                      # bootstrap, migraciones, semilla, ingesta, evaluación conversacional, utilidades
tests/                        # unitarias, integración (MySQL/Milvus reales) y validación oficial del checkpointer
public/demo/                  # chat web de demostración
docs/                         # esta documentación, diagramas y evidencias
```

**Justificación.** La organización sigue capas con dependencias hacia adentro:

- `http`/`channels` (entrada) → `services` (casos de uso) → `repositories`/`infrastructure` (detalles).
- El agente (`agent/`) es un módulo propio porque concentra la lógica conversacional y se prueba de forma aislada.

Ventajas:

- **Claridad:** cada carpeta responde a una pregunta ("¿cómo entra un mensaje de Messenger?" → `channels/messenger`).
- **Mantenibilidad:** las reglas del negocio y las frases obligatorias viven en un solo lugar (`config/business.js`).
- **Escalabilidad:** un canal nuevo (WhatsApp, Instagram) solo agrega un adaptador en `channels/` y un renderer, sin tocar el agente; cambiar MySQL o Milvus solo afecta a `infrastructure`/`repositories`.

## 1.4 Escalabilidad

| Aspecto | Decisión actual | Cómo escala |
|---|---|---|
| API sin estado | El estado conversacional vive en MySQL (checkpointer), no en memoria del proceso. | Réplicas horizontales detrás de un balanceador. |
| Orden por cliente | `KeyedQueue` en memoria. | Cola distribuida con agrupación por clave (BullMQ/Redis, SQS FIFO `MessageGroupId`) y *workers* separados del webhook. |
| Latencia | Respuesta entregada apenas está lista (`streamMode: "updates"`); compactación y extracción de memorias en segundo plano. Caché LRU de embeddings. | Modelo rápido para tareas auxiliares; el *prompt caching* de OpenAI aprovecha el prompt del sistema estable. |
| Base vectorial | Milvus standalone. | Milvus en clúster o Zilliz Cloud; las colecciones y el código no cambian. |
| MySQL | Pool de conexiones, índices por cliente/estado, deltas de canales en el checkpointer. | Réplicas de lectura para administración; purga o archivo de checkpoints antiguos. |
| Archivos | Disco local (volumen Docker). | Bucket S3/GCS con la misma interfaz (`mediaStore`). |
| Observabilidad | Logs JSON con `requestId`, latencia y herramientas usadas por turno. | Exportar a ELK/Datadog; trazas de LangGraph con LangSmith (opcional). |

## 1.5 Seguridad

- **Autenticidad de Meta:** firma `X-Hub-Signature-256` comparada en tiempo constante; *verify token* para la suscripción.
- **API:** claves en `X-API-Key` (chat y administración por separado), comparación en tiempo constante, *rate limiting*, `helmet` con CSP estricta, límites de tamaño y validación con zod de toda entrada.
- **Agente:**
  - El `customer.id` lo pone el servidor, nunca el modelo.
  - Precios y stock solo salen de MySQL.
  - El pedido se registra únicamente tras la confirmación explícita y valida stock otra vez dentro de la transacción.
  - El prompt incluye reglas contra *prompt injection*, que se prueban en la evaluación.
- **Datos:**
  - SQL siempre parametrizado.
  - Usuario de BD sin privilegios de administrador.
  - TLS hacia MySQL.
  - Los logs ocultan teléfono, dirección y tokens.
  - Los archivos recibidos de clientes se guardan en una carpeta privada (no servida por HTTP).
- **Secretos:** solo en variables de entorno (`.env` fuera del repositorio; `.env.example` documentado).
- **Política de Messenger:** los mensajes proactivos respetan la ventana de 24 h; fuera de ella se registran como "no entregados" (requerirían la etiqueta `HUMAN_AGENT` aprobada por Meta).
