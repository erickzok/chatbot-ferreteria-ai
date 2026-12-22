// Traduce la respuesta independiente del canal ({ text, components, audio }) a mensajes nativos de Messenger:
// texto (en partes de ≤ 2000 caracteres), respuestas rápidas, carrusel (generic template), plantilla de botones,
// plantilla multimedia, recibo (receipt template), imágenes y notas de voz.
import path from 'node:path';
import { BUSINESS } from '../../config/business.js';
import { splitMessage, formatPEN } from '../../shared/text.js';
import { PRODUCT_IMAGES_DIR } from '../../infrastructure/storage/mediaStore.js';
import { productRepository } from '../../repositories/productRepository.js';

const cut = (s, n) => (s && s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Plantilla genérica (carrusel) con hasta 10 tarjetas. Las imágenes deben ser URLs públicas (HTTPS). */
export function carouselMessage(products) {
  return {
    attachment: {
      type: 'template',
      payload: {
        template_type: 'generic',
        elements: products.slice(0, 10).map((p) => ({
          title: cut(p.name, 80),
          subtitle: cut(`${formatPEN(p.price)} · ${p.stock > 0 ? `Stock: ${p.stock}` : 'Sin stock'} · ${p.description}`, 80),
          ...(p.imageUrl?.startsWith('https://') ? { image_url: p.imageUrl } : {}),
          buttons: [
            ...(p.stock > 0 ? [{ type: 'postback', title: 'Agregar al pedido', payload: `ADD_TO_ORDER:${p.id}` }] : []),
            { type: 'postback', title: 'Ver foto', payload: `PRODUCT_PHOTO:${p.id}` },
          ],
        })),
      },
    },
  };
}

/** Botones de confirmación del pedido (persisten en el chat, a diferencia de las respuestas rápidas). */
export function confirmationMessage({ draftId, total }) {
  return {
    attachment: {
      type: 'template',
      payload: {
        template_type: 'button',
        text: `¿Confirmas tu pedido por ${formatPEN(total)}? También puedes responder escribiendo.`,
        buttons: [
          { type: 'postback', title: '✅ Confirmar', payload: `CONFIRM_ORDER:${draftId}` },
          { type: 'postback', title: '✏️ Modificar', payload: `MODIFY_ORDER:${draftId}` },
          { type: 'postback', title: '❌ Cancelar', payload: `CANCEL_ORDER:${draftId}` },
        ],
      },
    },
  };
}

/** Recibo nativo de Messenger para el pedido registrado. */
export function receiptMessage(order) {
  const [street, ...rest] = order.deliveryAddress.split(',');
  return {
    attachment: {
      type: 'template',
      payload: {
        template_type: 'receipt',
        recipient_name: order.customerName,
        order_number: order.code,
        currency: BUSINESS.currency,
        payment_method: 'Transferencia, Yape o Plin',
        merchant_name: BUSINESS.name,
        timestamp: String(Math.floor(new Date(order.createdAt).getTime() / 1000)),
        address: {
          street_1: cut(street.trim(), 100),
          city: cut((rest.join(',').trim() || 'Lima'), 50),
          postal_code: '15001',
          state: 'Lima',
          country: 'PE',
        },
        elements: order.items.map((it) => ({ title: cut(it.productName, 80), quantity: it.quantity, price: it.subtotal, currency: BUSINESS.currency })),
        summary: { total_cost: order.total },
      },
    },
  };
}

/**
 * Construye la secuencia de envíos. Cada paso es { message } (JSON listo para la Send API) o
 * { upload: { filePath, type, mimeType, reusable, cacheProductId? }, buildMessage(attachmentId) } cuando primero hay que subir un archivo.
 * @param {{ text?: string, components?: any[], audio?: { absPath: string, mimeType: string }|null }} response
 */
export async function renderForMessenger(response) {
  const steps = [];
  const components = response.components ?? [];

  if (response.audio?.absPath) {
    steps.push({ upload: { filePath: response.audio.absPath, type: 'audio', mimeType: response.audio.mimeType }, buildMessage: (id) => ({ attachment: { type: 'audio', payload: { attachment_id: id } } }) });
  }

  const sharePhone = components.some((c) => c.type === 'share_phone');
  const parts = splitMessage(response.text ?? '', 2000);
  parts.forEach((part, i) => {
    const isLast = i === parts.length - 1;
    steps.push({ message: { text: part, ...(isLast && sharePhone ? { quick_replies: [{ content_type: 'user_phone_number' }] } : {}) } });
  });

  for (const c of components) {
    if (c.type === 'product_carousel') steps.push({ message: carouselMessage(c.products) });
    if (c.type === 'order_confirmation') steps.push({ message: confirmationMessage(c) });
    if (c.type === 'receipt') steps.push({ message: receiptMessage(c.order) });
    if (c.type === 'image' && c.absPath) {
      steps.push({ upload: { filePath: c.absPath, type: 'image', mimeType: 'image/png' }, buildMessage: (id) => ({ attachment: { type: 'image', payload: { attachment_id: id } } }) });
    }
    if (c.type === 'product_media') {
      const p = c.product;
      const media = (id) => ({
        attachment: {
          type: 'template',
          payload: {
            template_type: 'media',
            elements: [{ media_type: 'image', attachment_id: id, buttons: p.stock > 0 ? [{ type: 'postback', title: 'Agregar al pedido', payload: `ADD_TO_ORDER:${p.id}` }] : undefined }],
          },
        },
      });
      if (p.messengerAttachmentId) steps.push({ message: media(p.messengerAttachmentId) });
      else if (p.imageFile) {
        steps.push({
          upload: { filePath: path.join(PRODUCT_IMAGES_DIR, p.imageFile), type: 'image', mimeType: 'image/jpeg', reusable: true, cacheProductId: p.id },
          buildMessage: media,
        });
      }
    }
  }
  return steps;
}

/** Guarda en MySQL el attachment_id reutilizable de la foto de un producto (se sube a Meta una sola vez). */
export async function cacheProductAttachment(productId, attachmentId) {
  await productRepository.setMessengerAttachmentId(productId, attachmentId);
}
