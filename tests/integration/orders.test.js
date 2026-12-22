// Integración contra MySQL real (base ferreteria_test): registro transaccional, concurrencia e idempotencia.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { orderService } from '../../src/services/orderService.js';
import { seed } from '../../scripts/lib/setup.js';
import { BusinessRuleError, ValidationError } from '../../src/shared/errors.js';
import { prepareTestDatabase, testPool } from '../helpers/db.js';

let db;
let customer;
const contact = { customerName: 'Ana Díaz Torres', phone: '987654321', address: 'Av. Túpac Amaru 1500, Comas' };

beforeAll(async () => {
  await prepareTestDatabase();
  db = testPool();
});

beforeEach(async () => {
  await db.query('DELETE FROM order_items');
  await db.query('DELETE FROM orders');
  await seed({ resetStock: true, logger: { info() {} } }, db);
  await db.query(`INSERT INTO customers (channel, external_id) VALUES ('api', 'cliente-prueba') ON DUPLICATE KEY UPDATE last_seen_at = NOW()`);
  const [rows] = await db.query(`SELECT id, channel FROM customers WHERE external_id = 'cliente-prueba'`);
  customer = { id: Number(rows[0].id), channel: rows[0].channel };
});

afterAll(async () => db.end());

const productId = async (sku) => Number((await db.query('SELECT id FROM products WHERE sku = ?', [sku]))[0][0].id);
const stockOf = async (id) => Number((await db.query('SELECT stock FROM products WHERE id = ?', [id]))[0][0].stock);

describe('orderService.checkAvailability', () => {
  it('calcula subtotales y total con precios de la base y detecta stock insuficiente', async () => {
    const cemento = await productId('CEM-PORT-I-425');
    const llave = await productId('LLA-STI-14');
    const res = await orderService.checkAvailability([{ productId: cemento, quantity: 2 }, { productId: llave, quantity: 3 }], db);
    expect(res.lines[0]).toMatchObject({ ok: true, subtotal: 57 });
    expect(res.lines[1]).toMatchObject({ ok: false, available: 1 });
    expect(res.allAvailable).toBe(false);
  });
});

describe('orderService.createOrder', () => {
  it('registra pedido, detalle, descuenta stock y guarda los datos del cliente', async () => {
    const cemento = await productId('CEM-PORT-I-425');
    const brocha = await productId('BRO-2-SINT');
    const { order } = await orderService.createOrder(
      { customer, conversationId: null, channel: 'api', draftId: 'd1', ...contact, items: [{ productId: cemento, quantity: 3 }, { productId: brocha, quantity: 2 }] },
      db,
    );
    expect(order.code).toMatch(/^PED-\d{8}-\d{5}$/);
    expect(order.total).toBe(102.5);
    expect(order.items).toHaveLength(2);
    expect(await stockOf(cemento)).toBe(7);
    expect(await stockOf(brocha)).toBe(3);
    const [[c]] = await db.query('SELECT full_name, phone FROM customers WHERE id = ?', [customer.id]);
    expect(c).toMatchObject({ full_name: contact.customerName, phone: contact.phone });
  });

  it('es idempotente: confirmar dos veces el mismo borrador no duplica el pedido', async () => {
    const foco = await productId('FOC-LED-12W-E27');
    const input = { customer, conversationId: null, channel: 'api', draftId: 'd2', ...contact, items: [{ productId: foco, quantity: 1 }] };
    const a = await orderService.createOrder(input, db);
    const b = await orderService.createOrder(input, db);
    expect(b.duplicated).toBe(true);
    expect(b.order.id).toBe(a.order.id);
    expect(await stockOf(foco)).toBe(3);
  });

  it('concurrencia: dos clientes compran a la vez la única llave Stillson y solo uno lo logra', async () => {
    const llave = await productId('LLA-STI-14');
    const attempt = (draftId) =>
      orderService.createOrder({ customer, conversationId: null, channel: 'api', draftId, ...contact, items: [{ productId: llave, quantity: 1 }] }, db);
    const results = await Promise.allSettled([attempt('x1'), attempt('x2')]);
    const ok = results.filter((r) => r.status === 'fulfilled');
    const failed = results.filter((r) => r.status === 'rejected');
    expect(ok).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect(failed[0].reason).toBeInstanceOf(BusinessRuleError);
    expect(await stockOf(llave)).toBe(0);
  });

  it('rechaza datos de contacto inválidos', async () => {
    const foco = await productId('FOC-LED-12W-E27');
    await expect(
      orderService.createOrder({ customer, conversationId: null, channel: 'api', draftId: 'd3', customerName: 'A', phone: '123', address: 'x', items: [{ productId: foco, quantity: 1 }] }, db),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('al cancelar un pedido se devuelve el stock', async () => {
    const pintura = await productId('PIN-LAT-BLA-1GL');
    const { order } = await orderService.createOrder({ customer, conversationId: null, channel: 'api', draftId: 'd4', ...contact, items: [{ productId: pintura, quantity: 2 }] }, db);
    expect(await stockOf(pintura)).toBe(3);
    await orderService.updateStatus(order.code, 'cancelado', db);
    expect(await stockOf(pintura)).toBe(5);
  });
});
