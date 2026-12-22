# Chatbot inteligente de atención al cliente para ferretería

Asistente conversacional para **Facebook Messenger** de una ferretería: responde preguntas frecuentes, consulta productos, precios y stock, y **registra pedidos de varios productos** conversando en lenguaje natural. Entiende **texto, notas de voz e imágenes** y puede responder con **notas de voz, fotos, carruseles, botones y recibos nativos**.

**Stack:** Node.js 24 · Express 5 · **LangGraph.js** · OpenAI (`gpt-5.4-mini`, visión, transcripción, TTS, embeddings) · **MySQL 8.4** · **Milvus 3.0** · Docker Compose.

![Arquitectura](docs/diagramas/01-componentes.png)

## Qué lo distingue

- **Agente autónomo.** El modelo decide por sí mismo cuándo necesita información externa (base de conocimiento en Milvus, catálogo, stock en MySQL, pedidos) a través de 12 herramientas. No hay menús ni árboles de decisión.
- **Memoria persistente en tres capas:**
  - **Checkpointer propio sobre MySQL** (`MySQLSaver`) que pasa las **720 pruebas** de la suite oficial de LangGraph.
  - **Store de largo plazo** (`MySQLStore`) con índice semántico en Milvus.
  - Compactación automática del historial.
- **Confirmación del pedido con *human-in-the-loop*.** El grafo se pausa con `interrupt()` y se reanuda con la respuesta del cliente (texto, voz o botón), incluso tras reiniciar el servidor. El registro es transaccional e idempotente, con bloqueo de filas.
- **Búsqueda híbrida en Milvus** (vectores densos + BM25 en español) para FAQ y catálogo. Entiende "wincha", "varilla" o "algo para pintar la sala". **Precio y stock siempre salen de MySQL.**
- **Reglas del examen garantizadas en código:** saludo exacto en el primer contacto y frase exacta cuando no hay información (que además queda registrada como consulta pendiente).
- **Flujo adicional de consultas pendientes:** el administrador responde, el bot **aprende** la respuesta (Milvus) y **notifica** al cliente por Messenger.
- **Multimodal de ida y vuelta:**
  - Entrada: notas de voz (transcripción) e imágenes (visión: lista de compras manuscrita, foto de una herramienta).
  - Salida: notas de voz (TTS), fotos de productos y comprobante en PNG.
- **Componentes nativos de Messenger:** carrusel, plantilla de botones, recibo, plantilla multimedia, respuesta rápida para compartir el celular, menú persistente y botón "Empezar".

## Inicio rápido

Requisitos: Docker Desktop y una API key de OpenAI.

```bash
cp .env.example .env          # completar OPENAI_API_KEY y contraseñas
docker compose up -d --build  # MySQL + Milvus (etcd, minio) + Attu + API
```

El contenedor de la API aplica migraciones, carga el catálogo y las preguntas frecuentes, y genera los embeddings en Milvus automáticamente.

| Servicio | URL |
|---|---|
| API | http://localhost:3000 (`/health/ready`) |
| Chat web de demostración | http://localhost:3000/demo |
| Attu (UI de Milvus) | http://localhost:8001 |
| MySQL | `localhost:3308` |

Probar por API:

```bash
curl -X POST http://localhost:3000/api/v1/chat -H "X-API-Key: $CHAT_API_KEY" -H "Content-Type: application/json" \
  -d '{"user_id":"cliente-1","message":"Hola, quiero 3 bolsas de cemento y 2 brochas"}'
```

Para Messenger, seguir [docs/05-messenger.md](docs/05-messenger.md).

### Desarrollo local (sin contenedor de la API)

```bash
npm install
docker compose up -d mysql milvus attu
npm run bootstrap   # migraciones + semilla + ingesta
npm run dev
```

## Documentación

| Documento | Contenido |
|---|---|
| [docs/01-arquitectura.md](docs/01-arquitectura.md) | Diagrama de componentes, flujo de comunicación, estructura de carpetas, escalabilidad y seguridad |
| [docs/02-base-de-datos.md](docs/02-base-de-datos.md) | Esquema MySQL y base vectorial (qué se guarda en Milvus y por qué) |
| [docs/03-api.md](docs/03-api.md) | Endpoints, manejo de errores, estructura del código y contexto de conversación |
| [docs/04-agente-memoria-prompting.md](docs/04-agente-memoria-prompting.md) | Grafo LangGraph, autonomía, memoria persistente y técnicas de prompting |
| [docs/05-messenger.md](docs/05-messenger.md) | Integración con Messenger, componentes nativos y configuración de Meta |
| [docs/06-pruebas.md](docs/06-pruebas.md) | Estrategia de pruebas y resultados |
| [docs/entregable/Informe-desarrollo-y-evidencias.pdf](docs/entregable/Informe-desarrollo-y-evidencias.pdf) | Informe breve: arquitectura, 17 casos probados en Messenger con capturas y resultados |
| [docs/entregable/](docs/entregable/) | **Documento Word y PDF** con el flujo completo de comunicación |
| [docs/evidencias/](docs/evidencias/) | Evaluación conversacional y capturas de Messenger |

## Pruebas

**Resultados:**

- **773/773** pruebas automáticas (incluye las 720 de la suite oficial de validación del checkpointer).
- **22/22** escenarios de evaluación conversacional contra OpenAI real.
- **Prueba en Messenger real** con capturas en [docs/05-messenger.md](docs/05-messenger.md#54-evidencias-messenger-real).

![Demo web](docs/evidencias/demo-web-carrusel.png)

```bash
npm test               # unitarias + integración (MySQL/Milvus reales) + validación oficial del checkpointer
npm run eval           # evaluación conversacional contra OpenAI (22 escenarios, genera reporte)
```

## Variables de entorno

Ver [.env.example](.env.example). Las principales son:

- `OPENAI_API_KEY`;
- credenciales de MySQL;
- `META_PAGE_ACCESS_TOKEN`, `META_APP_SECRET`, `META_VERIFY_TOKEN` y `META_PAGE_ID`;
- `PUBLIC_BASE_URL` (dominio HTTPS público);
- `CHAT_API_KEY` y `ADMIN_API_KEY`.

## Licencia

MIT
