// Comprobante del pedido como imagen PNG (SVG → PNG con resvg, sin dependencias del sistema).
import { Resvg } from '@resvg/resvg-js';
import path from 'node:path';
import { BUSINESS } from '../config/business.js';
import { formatPEN } from '../shared/text.js';

const FONTS = [path.resolve('assets/fonts/Inter-Regular.ttf'), path.resolve('assets/fonts/Inter-Bold.ttf')];
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const truncate = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** @param {Awaited<ReturnType<import('./orderService.js').orderService.findById>>} order */
export function renderReceiptPng(order) {
  const width = 900;
  const rowH = 46;
  const top = 320;
  const height = top + order.items.length * rowH + 230;
  const fecha = new Date(order.createdAt).toLocaleString('es-PE', { timeZone: BUSINESS.timezone, dateStyle: 'medium', timeStyle: 'short' });

  const rows = order.items
    .map((it, i) => {
      const y = top + i * rowH;
      return `
      <rect x="40" y="${y - 30}" width="${width - 80}" height="${rowH}" fill="${i % 2 ? '#ffffff' : '#f6f7f9'}"/>
      <text x="60" y="${y}" class="t">${esc(truncate(it.productName, 46))}</text>
      <text x="610" y="${y}" class="t" text-anchor="end">${it.quantity}</text>
      <text x="730" y="${y}" class="t" text-anchor="end">${formatPEN(it.unitPrice)}</text>
      <text x="${width - 60}" y="${y}" class="b" text-anchor="end">${formatPEN(it.subtotal)}</text>`;
    })
    .join('');

  const yTotal = top + order.items.length * rowH + 20;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <style>
    .t { font-family: Inter; font-size: 22px; fill: #1f2937; }
    .b { font-family: Inter; font-size: 22px; font-weight: 700; fill: #111827; }
    .h { font-family: Inter; font-size: 18px; font-weight: 700; fill: #6b7280; letter-spacing: 1px; }
    .s { font-family: Inter; font-size: 19px; fill: #4b5563; }
  </style>
  <rect width="100%" height="100%" fill="#ffffff"/>
  <rect width="100%" height="120" fill="#f97316"/>
  <text x="40" y="58" font-family="Inter" font-size="34" font-weight="700" fill="#ffffff">${esc(BUSINESS.name)}</text>
  <text x="40" y="96" font-family="Inter" font-size="21" fill="#ffedd5">Comprobante de pedido · ${esc(order.code)}</text>
  <text x="40" y="160" class="s">Cliente: ${esc(order.customerName)} · Celular: ${esc(order.phone)}</text>
  <text x="40" y="192" class="s">Entrega: ${esc(truncate(order.deliveryAddress, 70))}</text>
  <text x="40" y="224" class="s">Fecha: ${esc(fecha)} · Estado: ${esc(order.status)}</text>
  <text x="60" y="${top - 45}" class="h">PRODUCTO</text>
  <text x="610" y="${top - 45}" class="h" text-anchor="end">CANT.</text>
  <text x="730" y="${top - 45}" class="h" text-anchor="end">P. UNIT.</text>
  <text x="${width - 60}" y="${top - 45}" class="h" text-anchor="end">SUBTOTAL</text>
  ${rows}
  <line x1="40" y1="${yTotal}" x2="${width - 40}" y2="${yTotal}" stroke="#e5e7eb" stroke-width="2"/>
  <text x="${width - 60}" y="${yTotal + 50}" font-family="Inter" font-size="30" font-weight="700" fill="#f97316" text-anchor="end">Total: ${formatPEN(order.total)}</text>
  <text x="40" y="${yTotal + 110}" class="s">Medios de pago: ${esc(BUSINESS.paymentMethods.join(', '))}.</text>
  <text x="40" y="${yTotal + 145}" class="s">Atención: lunes a sábado de 8:00 a.m. a 6:00 p.m.</text>
</svg>`;

  const resvg = new Resvg(svg, { font: { fontFiles: FONTS, loadSystemFonts: false, defaultFontFamily: 'Inter' }, fitTo: { mode: 'width', value: width } });
  return resvg.render().asPng();
}
