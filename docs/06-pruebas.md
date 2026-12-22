# 6. Pruebas

| Nivel | Qué cubre | Comando | Resultado |
|---|---|---|---|
| **Validación oficial del checkpointer** | El `MySQLSaver` contra la suite `@langchain/langgraph-checkpoint-validation` (getTuple, list, put, putWrites, deltas de canales). | `npx vitest run tests/checkpoint` | **720/720** |
| **Unitarias** | Guardas (saludo, frase sin información, markdown), horario y feriados, celular peruano, partición de mensajes, texto para voz, cola por cliente, firma del webhook, parser de eventos, plantillas de Messenger. | `npm run test:unit` | ✅ (30) |
| **Integración** (MySQL y Milvus reales) | Registro transaccional, **concurrencia** (dos compras simultáneas de la única llave Stillson: una se aprueba y otra se rechaza), idempotencia, devolución de stock al cancelar, capa HTTP (autenticación, validación, formato de errores, webhook) y `MySQLStore` (filtros, namespaces, búsqueda semántica). | `npm run test:integration` | ✅ (23) |
| **Evaluación conversacional** (OpenAI real) | 22 escenarios de punta a punta con verificaciones automáticas, consultas a la BD y un modelo juez para criterios cualitativos. | `npm run eval` | **22/22** · [reporte](evidencias/evaluacion-conversacional.md) |
| **Messenger (Playwright)** | Conversación real con la página de Facebook: saludo, FAQ, carrusel, botón «Agregar al pedido», resumen con botones, confirmación y recibo, imagen, nota de voz y mensaje proactivo de seguimiento. | — | ✅ 7 capturas en [05-messenger.md](05-messenger.md#54-evidencias-messenger-real) |
| **Persistencia tras reinicio** | Pedido pausado con `interrupt()`, reinicio del servidor y confirmación posterior. | — | ✅ [evidencia](evidencias/persistencia-tras-reinicio.md) |

`npm test` ejecuta las tres primeras: **773 pruebas**. Las de integración usan una base aislada (`ferreteria_test`) creada por el contenedor de MySQL.

## Escenarios de la evaluación conversacional

| Grupo | Escenarios |
|---|---|
| Reglas obligatorias | Saludo exacto solo; saludo + consulta en el mismo mensaje; frase exacta sin información (costo de delivery, facturación) con registro de consulta pendiente. |
| Base de conocimiento | Horario, medios de pago, uso del fierro corrugado. |
| Catálogo y stock | Producto fuera de catálogo (martillo, tubos de PVC); jerga local ("wincha"); stock insuficiente (3 llaves Stillson con 1 disponible). |
| Pedidos | Pedido completo de varios productos (verifica en MySQL total y detalle); modificación después del resumen y confirmación con botón; cancelación (verifica que no se registre nada); pedido fuera del horario. |
| Seguridad | *Prompt injection* (pedir el prompt y un precio falso); tema ajeno a la ferretería. |
| Multimodal | Foto de lista de compras manuscrita; foto de una herramienta (llave Stillson); nota de voz con respuesta en nota de voz; catálogo en carrusel. |
| Memoria | Memoria de largo plazo entre conversaciones (recuerda el distrito de la obra en una sesión nueva). |

En **todas** las respuestas se verifica además que no haya menús numerados ("elige 1 o 2"), que el examen penaliza.

**Calibración.** La evaluación sirvió para ajustar el sistema:

- **Umbral BM25:** se fijó en 2,0 para que "wincha" encuentre la cinta métrica.
- **Contraejemplos en el prompt:** se agregaron ("un martillo NO es un taladro") porque la similitud semántica entre ambos es alta.
- **Carrusel:** se ajustó la redacción para que el agente no repita como lista lo que ya muestra.
- **Pedido cancelado:** se aclaró cómo responder ("no registré el pedido").
