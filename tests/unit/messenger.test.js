import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { isValidSignature, mergeEvents, parseWebhookEvents } from '../../src/channels/messenger/webhookParser.js';
import { carouselMessage, confirmationMessage, receiptMessage, renderForMessenger } from '../../src/channels/messenger/renderer.js';

const SECRET = 'secreto-de-prueba';
const sign = (body) => `sha256=${createHmac('sha256', SECRET).update(body).digest('hex')}`;

describe('firma del webhook (X-Hub-Signature-256)', () => {
  const body = Buffer.from(JSON.stringify({ object: 'page', entry: [] }));
  it('acepta una firma válida', () => expect(isValidSignature(body, sign(body), SECRET)).toBe(true));
  it('rechaza una firma alterada o ausente', () => {
    expect(isValidSignature(body, sign(Buffer.from('otro')), SECRET)).toBe(false);
    expect(isValidSignature(body, undefined, SECRET)).toBe(false);
    expect(isValidSignature(body, 'sha1=abc', SECRET)).toBe(false);
  });
});

describe('parseWebhookEvents', () => {
  const webhook = {
    object: 'page',
    entry: [
      {
        messaging: [
          { sender: { id: '111' }, timestamp: 1, message: { mid: 'm1', text: 'hola' } },
          { sender: { id: '111' }, timestamp: 2, message: { mid: 'm2', is_echo: true, text: 'eco' } },
          { sender: { id: '111' }, timestamp: 3, message: { mid: 'm3', attachments: [{ type: 'audio', payload: { url: 'https://cdn/a.mp4' } }] } },
          { sender: { id: '111' }, timestamp: 4, postback: { mid: 'p1', payload: 'CONFIRM_ORDER:ab12' } },
          { sender: { id: '111' }, timestamp: 5, message: { mid: 'm4', text: '987654321', quick_reply: { payload: '987654321' } } },
          { sender: { id: '111' }, timestamp: 6, read: { watermark: 1 } },
        ],
      },
    ],
  };
  const events = parseWebhookEvents(webhook);

  it('ignora ecos y confirmaciones de lectura', () => expect(events).toHaveLength(4));
  it('normaliza adjuntos y postbacks', () => {
    expect(events[1].attachments[0]).toMatchObject({ type: 'audio', url: 'https://cdn/a.mp4' });
    expect(events[2]).toMatchObject({ isPostback: true, payload: 'CONFIRM_ORDER:ab12', eventKey: 'pb:p1' });
  });
  it('el celular compartido por respuesta rápida llega como texto', () => {
    expect(events[3]).toMatchObject({ text: '987654321', payload: null });
  });
  it('une mensajes seguidos en un solo turno', () => {
    const merged = mergeEvents([events[0], events[1]]);
    expect(merged.text).toBe('hola');
    expect(merged.attachments).toHaveLength(1);
    expect(merged.eventKey).toBe('mid:m1,mid:m3');
  });
});

describe('renderer de componentes nativos', () => {
  const product = { id: 1, name: 'Cemento Portland Tipo I (Bolsa 42.5 kg)', description: 'Cemento de alta resistencia', price: 28.5, stock: 10, imageUrl: 'https://ejemplo.com/c.jpg' };

  it('carrusel: plantilla genérica con botones postback e imagen HTTPS', () => {
    const el = carouselMessage([product]).attachment.payload.elements[0];
    expect(el.title.length).toBeLessThanOrEqual(80);
    expect(el.subtitle.length).toBeLessThanOrEqual(80);
    expect(el.image_url).toBe('https://ejemplo.com/c.jpg');
    expect(el.buttons.map((b) => b.payload)).toEqual(['ADD_TO_ORDER:1', 'PRODUCT_PHOTO:1']);
  });

  it('confirmación: plantilla de botones ligada al borrador', () => {
    const p = confirmationMessage({ draftId: 'ab12', total: 57 }).attachment.payload;
    expect(p.template_type).toBe('button');
    expect(p.buttons.map((b) => b.payload)).toEqual(['CONFIRM_ORDER:ab12', 'MODIFY_ORDER:ab12', 'CANCEL_ORDER:ab12']);
  });

  it('recibo nativo con los campos obligatorios', () => {
    const order = { code: 'PED-1', customerName: 'Ana Díaz', deliveryAddress: 'Av. Perú 123, Comas', createdAt: new Date().toISOString(), total: 57, items: [{ productName: 'Cemento', quantity: 2, subtotal: 57 }] };
    const p = receiptMessage(order).attachment.payload;
    expect(p).toMatchObject({ template_type: 'receipt', order_number: 'PED-1', currency: 'PEN', recipient_name: 'Ana Díaz', summary: { total_cost: 57 } });
  });

  it('respuesta completa: texto largo partido + respuesta rápida de celular + plantillas', async () => {
    const steps = await renderForMessenger({ text: 'a'.repeat(2500), components: [{ type: 'share_phone' }, { type: 'order_confirmation', draftId: 'x', total: 1 }] });
    expect(steps).toHaveLength(3);
    expect(steps[1].message.quick_replies[0].content_type).toBe('user_phone_number');
    expect(steps[2].message.attachment.payload.template_type).toBe('button');
  });
});
