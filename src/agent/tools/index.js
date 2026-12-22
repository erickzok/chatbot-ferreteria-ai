// Herramientas del agente. El modelo decide de forma autónoma cuándo y cuáles usar.
//
// Principios:
//  - El cliente (customer.id) se toma del ESTADO del grafo, nunca de argumentos del modelo (evita suplantación).
//  - Precio y stock siempre salen de MySQL; las herramientas nunca aceptan precios del modelo.
//  - Los errores esperados se devuelven como resultado legible (el agente los explica), no como excepciones.
//  - Las herramientas que muestran algo al cliente devuelven un Command que agrega "componentes" al estado;
//    cada canal los dibuja a su manera (plantillas de Messenger, JSON de la API, HTML de la demo).
import { randomUUID } from 'node:crypto';
import { tool } from '@langchain/core/tools';
import { ToolMessage } from '@langchain/core/messages';
import { Command, getCurrentTaskInput } from '@langchain/langgraph';
import { z } from 'zod';
import { logger } from '../../config/logger.js';
import { knowledgeService } from '../../services/knowledgeService.js';
import { catalogService } from '../../services/catalogService.js';
import { orderService } from '../../services/orderService.js';
import { renderReceiptPng } from '../../services/receiptImage.js';
import { productRepository } from '../../repositories/productRepository.js';
import { customerRepository } from '../../repositories/customerRepository.js';
import { pendingQuestionRepository } from '../../repositories/misc.js';
import { saveMedia, productImageUrl } from '../../infrastructure/storage/mediaStore.js';
import { getStore, memoryNamespace } from '../persistence/index.js';
import { ValidationError } from '../../shared/errors.js';

const json = (data) => JSON.stringify(data);

/** Respuesta de herramienta que además actualiza el estado del grafo. */
function withState(config, name, content, update) {
  return new Command({
    update: {
      ...update,
      messages: [new ToolMessage({ content: typeof content === 'string' ? content : json(content), tool_call_id: config.toolCall.id, name })],
    },
  });
}

/** Envuelve la lógica para registrar errores y devolver un resultado entendible por el agente. */
function safe(name, fn) {
  return async (input, config) => {
    try {
      return await fn(input, config);
    } catch (err) {
      logger.error({ tool: name, err: err.message }, 'Error en herramienta');
      return json({ ok: false, error: 'No se pudo completar la consulta en este momento. Explícale al cliente que hubo un inconveniente y ofrece intentarlo de nuevo.' });
    }
  };
}

const currentCustomer = () => getCurrentTaskInput()?.customer;

export const productCard = (p) => ({
  id: p.id,
  name: p.name,
  description: p.description,
  price: p.price,
  stock: p.stock,
  unitLabel: p.unitLabel,
  imageUrl: productImageUrl(p.imageFile),
  imageFile: p.imageFile,
  messengerAttachmentId: p.messengerAttachmentId,
});

const itemsSchema = z
  .array(
    z.object({
      producto_id: z.number().int().positive().describe('producto_id devuelto por buscar_productos o listar_catalogo'),
      cantidad: z.number().int().positive().describe('Cantidad solicitada'),
    }),
  )
  .min(1)
  .max(20);

export function buildTools() {
  const buscarInformacionTienda = tool(
    safe('buscar_informacion_tienda', async ({ consulta }) => {
      const resultados = await knowledgeService.search(consulta);
      if (!resultados.length) {
        return json({ resultados: [], nota: 'SIN_RESULTADOS: la base de conocimiento no tiene información sobre esto. Aplica la regla de "sin información".' });
      }
      return json({
        resultados: resultados.map((r) => ({ pregunta: r.question, respuesta: r.answer, similitud: r.semanticScore })),
        nota: 'Usa solo estas respuestas. Si ninguna responde exactamente la consulta, aplica la regla de "sin información".',
      });
    }),
    {
      name: 'buscar_informacion_tienda',
      description:
        'Busca en la base de conocimiento oficial de la ferretería (preguntas frecuentes): horarios, días de atención, delivery, medios de pago, requisitos para pedidos, usos y recomendaciones de productos.',
      schema: z.object({ consulta: z.string().min(2).describe('La pregunta del cliente, reformulada de forma clara y completa') }),
    },
  );

  const buscarProductos = tool(
    safe('buscar_productos', async ({ consulta }) => {
      const productos = await catalogService.search(consulta);
      if (!productos.length) {
        return json({ productos: [], nota: 'NINGUNO: no vendemos ese producto. Indica que no se tiene stock disponible de ese producto en este momento.' });
      }
      return json({
        productos,
        nota: 'Precios y stock reales. La relevancia es aproximada: verifica que el producto corresponda EXACTAMENTE al tipo de producto pedido; si no, no lo tenemos.',
      });
    }),
    {
      name: 'buscar_productos',
      description:
        'Busca productos del catálogo por nombre, descripción o uso (entiende sinónimos como "wincha" o "varilla"). Devuelve candidatos con producto_id, precio y stock actuales.',
      schema: z.object({ consulta: z.string().min(2).describe('Producto o necesidad del cliente, p. ej. "cinta métrica" o "algo para pintar paredes"') }),
    },
  );

  const listarCatalogo = tool(
    safe('listar_catalogo', async () => json({ productos: await catalogService.listAll() })),
    {
      name: 'listar_catalogo',
      description: 'Lista todos los productos que vende la ferretería, con precio y stock actuales.',
      schema: z.object({}),
    },
  );

  const verificarDisponibilidad = tool(
    safe('verificar_disponibilidad', async ({ items }) => {
      const res = await orderService.checkAvailability(items.map((i) => ({ productId: i.producto_id, quantity: i.cantidad })));
      return json({
        todo_disponible: res.allAvailable,
        total_disponible: res.total,
        lineas: res.lines.map((l) =>
          l.found
            ? { producto_id: l.productId, producto: l.name, cantidad: l.quantity, unidad: l.unitLabel, stock_disponible: l.available, precio_unitario: l.unitPrice, subtotal: l.subtotal, alcanza: l.ok }
            : { producto_id: l.productId, error: 'Producto inexistente' },
        ),
      });
    }),
    {
      name: 'verificar_disponibilidad',
      description: 'Verifica en la base de datos si hay stock suficiente para uno o varios productos y calcula subtotales y total con precios reales.',
      schema: z.object({ items: itemsSchema }),
    },
  );

  const mostrarProductos = tool(
    safe('mostrar_productos', async ({ producto_ids, formato }, config) => {
      const products = (await productRepository.findByIds(producto_ids)).map(productCard);
      if (!products.length) return json({ ok: false, error: 'No se encontraron esos productos.' });
      const components = formato === 'foto' ? products.slice(0, 3).map((p) => ({ type: 'product_media', product: p })) : [{ type: 'product_carousel', products: products.slice(0, 10) }];
      return withState(config, 'mostrar_productos', { ok: true, mostrado: products.map((p) => p.name), nota: 'Las tarjetas/fotos aparecerán debajo de tu mensaje: preséntalas con naturalidad (p. ej. "Aquí tienes…") sin repetir la lista completa. Las fotos son referenciales.' }, { components });
    }),
    {
      name: 'mostrar_productos',
      description: 'Muestra al cliente fotos de productos (formato "foto") o un carrusel con varias opciones y botones (formato "carrusel"). Úsalo como apoyo visual junto a tu respuesta.',
      schema: z.object({
        producto_ids: z.array(z.number().int().positive()).min(1).max(10),
        formato: z.enum(['foto', 'carrusel']),
      }),
    },
  );

  const prepararPedido = tool(
    safe('preparar_pedido', async ({ items, nombre_completo, celular, direccion }, config) => {
      let contact;
      try {
        contact = orderService.validateCustomerData({ customerName: nombre_completo, phone: celular, address: direccion });
      } catch (err) {
        if (err instanceof ValidationError) {
          return json({ ok: false, error: err.message, instruccion: 'Pide al cliente únicamente los datos faltantes o inválidos.' });
        }
        throw err;
      }
      const availability = await orderService.checkAvailability(items.map((i) => ({ productId: i.producto_id, quantity: i.cantidad })));
      if (!availability.allAvailable) {
        return json({
          ok: false,
          error: 'Stock insuficiente o producto inexistente',
          problemas: availability.lines.filter((l) => !l.ok).map((l) => ({ producto: l.name ?? l.productId, solicitado: l.quantity, disponible: l.available ?? 0 })),
          instruccion: 'Informa al cliente y pregunta cómo desea continuar.',
        });
      }
      const draftOrder = {
        id: randomUUID().slice(0, 8),
        items: availability.lines.map((l) => ({ productId: l.productId, name: l.name, quantity: l.quantity, unitLabel: l.unitLabel, unitPrice: l.unitPrice, subtotal: l.subtotal })),
        total: availability.total,
        ...contact,
        status: 'awaiting_confirmation',
        createdAt: new Date().toISOString(),
      };
      return withState(
        config,
        'preparar_pedido',
        { ok: true, nota: 'Resumen generado. El sistema se lo mostrará al cliente con botones de confirmación y esperará su respuesta.' },
        { draftOrder, awaitingConfirmation: true, orderNote: null },
      );
    }),
    {
      name: 'preparar_pedido',
      description:
        'Prepara el pedido final para que el cliente lo confirme. Requiere la lista final de productos (producto_id y cantidad), nombre completo, celular y dirección de entrega. Valida stock y datos; el sistema mostrará el resumen con botones de confirmación.',
      schema: z.object({
        items: itemsSchema,
        nombre_completo: z.string().describe('Nombre y apellido del cliente'),
        celular: z.string().describe('Número de celular peruano de 9 dígitos'),
        direccion: z.string().describe('Dirección completa de entrega (calle, número y distrito)'),
      }),
    },
  );

  const consultarMisPedidos = tool(
    safe('consultar_mis_pedidos', async () => {
      const customer = currentCustomer();
      const orders = await orderService.listByCustomer(customer.id, { limit: 5 });
      if (!orders.length) return json({ pedidos: [], nota: 'El cliente aún no tiene pedidos registrados.' });
      return json({
        pedidos: orders.map((o) => ({
          codigo: o.code,
          estado: o.status,
          total: o.total,
          fecha: o.createdAt,
          productos: o.items.map((i) => `${i.quantity} × ${i.productName}`),
          entrega: o.deliveryAddress,
        })),
      });
    }),
    {
      name: 'consultar_mis_pedidos',
      description: 'Consulta los últimos pedidos del cliente actual y su estado (registrado, confirmado, en camino, entregado, cancelado).',
      schema: z.object({}),
    },
  );

  const registrarConsultaPendiente = tool(
    safe('registrar_consulta_pendiente', async ({ pregunta }) => {
      const state = getCurrentTaskInput();
      const id = await pendingQuestionRepository.create({ customerId: state.customer.id, conversationId: state.conversationId, question: pregunta });
      return json({ ok: true, consulta_id: id, instruccion: 'Responde con la frase exacta de "sin información". El equipo responderá y el cliente recibirá la respuesta por este medio.' });
    }),
    {
      name: 'registrar_consulta_pendiente',
      description:
        'Registra una pregunta del cliente que no puedes responder con la información disponible, para que el equipo la responda y se le notifique después.',
      schema: z.object({ pregunta: z.string().min(3).describe('La pregunta del cliente, clara y autocontenida') }),
    },
  );

  const cambiarFormatoRespuesta = tool(
    safe('cambiar_formato_respuesta', async ({ formato }, config) => {
      const customer = currentCustomer();
      await customerRepository.setPreferredReplyFormat(customer.id, formato);
      return withState(config, 'cambiar_formato_respuesta', { ok: true, formato, nota: formato === 'audio' ? 'Desde ahora tus respuestas se enviarán también como nota de voz.' : 'Desde ahora responderás solo por texto.' }, {
        replyFormat: formato,
        customer: { ...customer, preferredReplyFormat: formato },
      });
    }),
    {
      name: 'cambiar_formato_respuesta',
      description: 'Cambia la preferencia del cliente para recibir las respuestas como nota de voz ("audio") o solo texto ("texto").',
      schema: z.object({ formato: z.enum(['audio', 'text']).describe('"audio" para notas de voz, "text" para solo texto') }),
    },
  );

  const ofrecerCompartirCelular = tool(
    safe('ofrecer_compartir_celular', async (_input, config) =>
      withState(config, 'ofrecer_compartir_celular', { ok: true, nota: 'Se mostrará un botón para compartir el celular; el cliente también puede escribirlo.' }, {
        components: [{ type: 'share_phone' }],
      }),
    ),
    {
      name: 'ofrecer_compartir_celular',
      description: 'Muestra un atajo para que el cliente comparta su número de celular con un toque (en Messenger usa el número de su perfil).',
      schema: z.object({}),
    },
  );

  const enviarComprobanteImagen = tool(
    safe('enviar_comprobante_imagen', async ({ codigo_pedido }, config) => {
      const state = getCurrentTaskInput();
      const orders = await orderService.listByCustomer(state.customer.id, { limit: 10 });
      const order = codigo_pedido ? orders.find((o) => o.code === codigo_pedido.trim().toUpperCase()) : orders[0];
      if (!order) return json({ ok: false, error: 'No se encontró ese pedido para este cliente.' });
      const png = renderReceiptPng(order);
      const saved = await saveMedia(png, { ext: 'png', prefix: `comprobante-${order.code}`, mimeType: 'image/png' });
      return withState(config, 'enviar_comprobante_imagen', { ok: true, pedido: order.code, nota: 'El comprobante se enviará como imagen.' }, {
        components: [{ type: 'image', url: saved.url, relativeUrl: saved.relativeUrl, fileName: saved.fileName, absPath: saved.absPath, caption: `Comprobante ${order.code}` }],
      });
    }),
    {
      name: 'enviar_comprobante_imagen',
      description: 'Genera y envía el comprobante de un pedido del cliente como imagen. Si no se indica el código, usa el pedido más reciente.',
      schema: z.object({ codigo_pedido: z.string().optional().describe('Código del pedido, p. ej. PED-20261221-00001') }),
    },
  );

  const recordarDatoCliente = tool(
    safe('recordar_dato_cliente', async ({ dato }) => {
      const customer = currentCustomer();
      await getStore().put(memoryNamespace(customer.id), randomUUID(), { text: dato, source: 'agente', createdAt: new Date().toISOString() });
      return json({ ok: true, nota: 'Dato guardado en la memoria de largo plazo del cliente.' });
    }),
    {
      name: 'recordar_dato_cliente',
      description: 'Guarda un dato duradero y útil del cliente en su memoria de largo plazo (p. ej. "su obra está en Comas", "prefiere entregas por la tarde"). NO la uses para nombre, celular ni dirección: esos datos se registran automáticamente con el pedido.',
      schema: z.object({ dato: z.string().min(5).max(300).describe('El dato en una frase corta, en tercera persona') }),
    },
  );

  return [
    buscarInformacionTienda,
    buscarProductos,
    listarCatalogo,
    verificarDisponibilidad,
    mostrarProductos,
    prepararPedido,
    consultarMisPedidos,
    registrarConsultaPendiente,
    cambiarFormatoRespuesta,
    ofrecerCompartirCelular,
    enviarComprobanteImagen,
    recordarDatoCliente,
  ];
}
