# 2. Diseño de base de datos

## 2.1 Esquema relacional (MySQL 8.4)

![Diagrama entidad-relación](diagramas/04-er-mysql.png)

Migraciones versionadas en `src/infrastructure/mysql/migrations/` (se aplican solas al arrancar, una sola vez cada una).

| Tabla | Qué guarda | Detalles de diseño |
|---|---|---|
| `customers` | Usuario por canal: PSID de Messenger o id de API, nombre, celular, dirección, formato de respuesta preferido. | `UNIQUE(channel, external_id)`. `last_inbound_at` sirve para la ventana de 24 h de Messenger. |
| `conversations` | Sesiones de conversación. Cada una tiene su `thread_id` del checkpointer de LangGraph y un `summary`. | Tras 24 h de inactividad se abre otra; el resumen anterior da continuidad. |
| `messages` | **Historial de conversación** legible: entrante/saliente, tipo (texto, audio, imagen, botón), contenido (incluye transcripciones y descripciones de imágenes), componentes enviados y herramientas usadas. | Independiente del checkpointer: sirve para auditoría, panel y reportes. |
| `products` | Catálogo del enunciado: precio, stock, unidad, sinónimos de búsqueda, foto y `messenger_attachment_id` reutilizable. | `CHECK (stock >= 0)`: imposible vender por debajo de cero. |
| `orders` | Pedidos: código, datos de entrega, estado, total. | `idempotency_key` única: confirmar dos veces no duplica. Código con fecha de Lima. |
| `order_items` | Detalle del pedido. | Copia del nombre y del precio al momento de la compra (el catálogo puede cambiar después). |
| `faqs` | Base de conocimiento: FAQ del enunciado y respuestas aprendidas. | Es la fuente para la ingesta en Milvus (`indexed_at`). |
| `pending_questions` | Consultas que el bot no pudo responder. | Ciclo `pendiente → respondida → notificada / no_entregada`. |
| `processed_events` | Eventos de webhook ya procesados. | Idempotencia ante reintentos de Meta. |
| `lg_checkpoints`, `lg_checkpoint_blobs`, `lg_checkpoint_writes` | **Memoria de corto plazo** de LangGraph (`MySQLSaver`). | Los valores de cada canal se guardan por versión: solo se escriben los que cambian. |
| `lg_store` | **Memoria de largo plazo** de LangGraph (`MySQLStore`). | Indexada semánticamente en Milvus. |

**Registro transaccional del pedido:**

1. `SELECT … FOR UPDATE` sobre los productos, en orden de `id` para evitar interbloqueos.
2. Se vuelve a validar el stock dentro de la transacción.
3. Se descuenta el stock y se insertan el pedido y su detalle.
4. Se actualizan los datos del cliente.

Una prueba de integración comprueba que dos clientes que compran a la vez la única llave Stillson terminan con un pedido aprobado y otro rechazado.

## 2.2 Base de datos vectorial (Milvus 3.0)

| Colección | Contenido | Uso |
|---|---|---|
| `faq_knowledge` | Pregunta + respuesta de cada FAQ y de cada respuesta aprendida. | RAG de la herramienta `buscar_informacion_tienda`. |
| `product_catalog` | Nombre + descripción + sinónimos locales de cada producto ("wincha", "varilla", "foco ahorrador"). | Herramienta `buscar_productos`: entiende cómo pide la gente el producto. |
| `memory_index` | Texto de cada recuerdo del cliente (namespace + clave). | Índice semántico del `MySQLStore`. |

**Por qué esta información y no otra:**

- **FAQ:** las preguntas de los clientes rara vez coinciden literalmente con las del enunciado ("¿abren el domingo?" ↔ "¿Atienden los domingos o feriados?"). La similitud semántica encuentra la respuesta correcta sin reglas manuales.
- **Catálogo:** el cliente describe necesidades ("algo para pintar la sala") o usa jerga ("wincha"). Milvus recupera candidatos y **el agente verifica** que sean el producto pedido. Las pruebas mostraron que "martillo" se parece al taladro (similitud 0,49), así que un umbral fijo no basta.
- **Lo que NO va a la base vectorial:** precio, stock y pedidos. Son datos transaccionales que cambian a cada venta; su única fuente de verdad es MySQL. Milvus solo devuelve ids y la herramienta consulta MySQL.

**Búsqueda híbrida.** Cada colección de FAQ y catálogo tiene dos índices:

- un vector denso (`text-embedding-3-small`, 1536 dimensiones, COSINE);
- un vector disperso **BM25** que Milvus genera con un analizador en español (minúsculas, sin tildes, palabras vacías y raíz de palabras).

Las dos búsquedas corren en paralelo y se fusionan con *Reciprocal Rank Fusion*. Se conservan ambos puntajes, que sirven de confianza para filtrar resultados irrelevantes. El sentido semántico capta la intención; BM25 asegura que términos exactos como "Stillson", "E27" o "1/2" pesen.

**Ingesta.** `npm run ingest` (y el arranque del contenedor) crea las colecciones si no existen e indexa lo que falte. Una respuesta aprendida en el flujo de consultas pendientes se indexa al instante.
