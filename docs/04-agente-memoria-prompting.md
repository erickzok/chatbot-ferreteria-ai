# 4. Agente (LangGraph), memoria persistente y prompting

## 4.1 Grafo principal

![Grafo LangGraph](diagramas/03-grafo-langgraph.png)

| Nodo | Qué hace |
|---|---|
| `prepare_input` | Convierte la entrada multimodal en un único mensaje: transcribe audios, analiza imágenes con visión (salida estructurada: tipo, descripción, texto visible, productos con cantidad) y traduce botones a intenciones ("Quiero agregar al pedido: …"). Decide si la respuesta irá en audio. |
| `load_memory` | Recupera la memoria de largo plazo del cliente. Si tiene pocos recuerdos, los carga todos; si tiene muchos, busca solo los más afines al mensaje (Milvus). |
| `agent` | `gpt-5.4-mini` (API de Responses, razonamiento bajo) con 12 herramientas. **Decide de forma autónoma** si necesita información externa y cuál. Un corte de seguridad lo obliga a responder si encadena demasiadas herramientas. |
| `tools` | `ToolNode` de LangGraph. Algunas herramientas devuelven un `Command` que actualiza el estado (componentes visuales, borrador del pedido, preferencia de audio). |
| `present_confirmation` | Resumen **determinista** del pedido (precios exactos de MySQL, sin redacción del modelo) con botones Confirmar / Modificar / Cancelar. |
| `await_confirmation` | **`interrupt()`**: el grafo se pausa y su estado queda en el checkpointer. El siguiente mensaje del cliente lo reanuda con `Command({ resume })`. Los botones se resuelven sin modelo; las respuestas libres ("dale", "mejor 3", una nota de voz) las clasifica un modelo rápido con salida estructurada. |
| `register_order` | Registra el pedido en una transacción. Si el stock cambió mientras tanto, no registra y avisa al agente para que lo explique. |
| `guardrails` | Reglas deterministas: saludo exacto en el primer contacto, frase exacta de "sin información" si se registró una consulta pendiente, limpieza de markdown y auditoría de montos no verificados. |
| `finalize_output` | Nota de voz (TTS) cuando el cliente habló por audio o lo pidió. |
| `compact_memory` | Resume y poda el historial cuando crece. |

### Autonomía: el agente decide cuándo consultar fuentes externas

No hay *router* de intenciones ni reglas tipo `if (mensaje incluye "precio")`. El modelo recibe las herramientas con descripciones precisas y una política clara (sección `<herramientas>` y `<fuentes_de_verdad>` del prompt). Ejemplos reales de la evaluación:

| Mensaje del cliente | Herramientas que el agente eligió |
|---|---|
| "Hola" | ninguna (solo saludo) |
| "¿puedo pagar con yape?" | `buscar_informacion_tienda` |
| "¿tienen martillos?" | `buscar_productos` → descarta el taladro → "no se tiene stock" |
| "quiero 3 bolsas de cemento, 2 brochas y una wincha" | `buscar_productos` ×3 en paralelo → `verificar_disponibilidad` |
| "¿cuánto cuesta el delivery?" | `buscar_informacion_tienda` → `registrar_consulta_pendiente` |
| "muéstrame todo con fotos" | `listar_catalogo` → `mostrar_productos` (carrusel) |
| "desde ahora respóndeme por audio" | `cambiar_formato_respuesta` |

### Herramientas

`buscar_informacion_tienda`, `buscar_productos`, `listar_catalogo`, `verificar_disponibilidad`, `mostrar_productos`, `preparar_pedido`, `consultar_mis_pedidos`, `registrar_consulta_pendiente`, `cambiar_formato_respuesta`, `ofrecer_compartir_celular`, `enviar_comprobante_imagen`, `recordar_dato_cliente`.

Principios:

- El cliente se toma del **estado del grafo**, nunca de argumentos del modelo.
- Precio y stock siempre desde MySQL.
- Los errores esperados vuelven como resultado legible.
- Los esquemas zod validan cada argumento.

## 4.2 Memoria persistente (tres capas)

![Memoria](diagramas/05-memoria.png)

### Corto plazo: `MySQLSaver` (checkpointer propio)

LangGraph no tiene un checkpointer oficial para MySQL (sí para Postgres, SQLite, Redis y MongoDB). `MySQLSaver` implementa `BaseCheckpointSaver` con la semántica del `MemorySaver` de referencia:

- `getTuple`, `list` con filtros por metadatos (`JSON_EXTRACT`), `put`, `putWrites` y `deleteThread`;
- escrituras normales idempotentes y escrituras especiales (error/interrupt) que reemplazan;
- migración de envíos pendientes de checkpoints antiguos.

Como el checkpointer de Postgres, guarda los **valores de cada canal por versión** (`lg_checkpoint_blobs`): un checkpoint solo escribe los canales que cambiaron.

**Validación:** pasa las **720 pruebas** de la suite oficial `@langchain/langgraph-checkpoint-validation`, incluida la de deltas, que los checkpointers oficiales de memoria, SQLite y MongoDB tienen marcada como pendiente.

Qué permite:

- La conversación continúa exactamente donde quedó, incluso tras reiniciar el servidor.
- El grafo puede **pausarse** esperando la confirmación del pedido y reanudarse horas después.
- Cualquier réplica de la API puede atender cualquier mensaje.
- Se puede inspeccionar el estado (`GET /api/v1/admin/conversations/:id/state`).

### Compactación del historial

Con más de 24 mensajes, `compact_memory` resume los antiguos (modelo rápido) y los elimina con `RemoveMessage`. Se conservan los últimos turnos completos, sin cortar un intercambio herramienta/respuesta. El resumen se inyecta en el prompt y se guarda en `conversations.summary`.

### Largo plazo: `MySQLStore` + Milvus

`MySQLStore` implementa `BaseStore` de LangGraph (`get`, `put`, `delete`, `search` con filtros y operadores, `listNamespaces`). Cada recuerdo vive en `lg_store` y su texto se vectoriza en la colección `memory_index`: *MySQL guarda el dato, Milvus el índice*.

- **Escritura:** después de cada turno, en segundo plano, un modelo rápido extrae hechos duraderos (obra, zona, oficio, preferencias). El agente también puede guardarlos con `recordar_dato_cliente`.
- **Lectura:** al empezar el turno, `load_memory` los incorpora al prompt.
- **Continuidad entre sesiones:** al abrir una conversación nueva, además se inyecta el resumen de la anterior. Escenario de la evaluación: el cliente cuenta que su obra está en Carabayllo; en una conversación nueva pregunta "¿te acuerdas en qué distrito es mi obra?" y el bot responde "Carabayllo".

## 4.3 Técnicas de prompting aplicadas

El prompt del sistema (`src/agent/prompts/systemPrompt.js`) se arma en cada turno. Técnicas:

1. **Estructura por secciones etiquetadas** (`<rol>`, `<contexto_actual>`, `<fuentes_de_verdad>`, `<herramientas>`, `<reglas_obligatorias>`, `<flujo_de_pedido>`, `<multimedia>`, `<estilo>`, `<seguridad>`, `<ejemplos>`). Separa responsabilidades y reduce ambigüedad.
2. **Contexto dinámico inyectado:** fecha y hora de Lima, estado de la tienda y próximo horario hábil (calculados en código, con feriados), datos guardados del cliente, pedido en curso, memorias, resúmenes y avisos del sistema. El modelo no tiene que "adivinar" la hora ni recordar datos.
3. **Grounding estricto:** "Productos, precios, stock… SOLO pueden salir de los resultados de tus herramientas". Más una instrucción explícita de consultar la herramienta aunque crea saber la respuesta.
4. **Política de uso de herramientas en lenguaje natural:** cuándo sirve cada una. Es la base de la autonomía: describe criterios, no flujos rígidos.
5. **Reglas obligatorias con texto literal:** las frases exigidas se insertan desde la configuración, para que el prompt y la validación en código coincidan carácter por carácter.
6. **Contraejemplos explícitos** donde los embeddings fallan: "un martillo NO es un taladro, un tubo de PVC NO es una llave Stillson".
7. ***Few-shot* breve** con las tres situaciones críticas (producto inexistente, sin información, pedido multiproducto), mostrando también qué herramientas se usan.
8. **Restricciones de formato del canal:** texto plano (Messenger no muestra markdown), longitud, formato de montos, y adaptación para nota de voz (frases cortas).
9. **Prohibición explícita de menús numerados** (penalizados por el examen); la evaluación verifica cada respuesta con una expresión regular.
10. **Seguridad en el prompt:** resistencia a *prompt injection*, no aceptar precios del cliente y no pedir datos sensibles.
11. **Prompts auxiliares especializados**, cada uno con una sola tarea y salida estructurada: clasificador de confirmación (con criterio de desempate conservador: "ante la duda, NO confirmar"), resumen de historial, extracción de memorias y redacción de seguimiento.
12. **Defensa en profundidad:** lo crítico no depende solo del prompt. Las guardas en código garantizan las frases obligatorias, el resumen del pedido es determinista y el registro exige confirmación explícita.
