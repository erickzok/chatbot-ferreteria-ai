// Pedidos: verificación de disponibilidad, validación de datos del cliente y registro transaccional.
import { createHash } from 'node:crypto';
import { getPool, withTransaction } from '../infrastructure/mysql/pool.js';
import { mapProduct, productRepository } from '../repositories/productRepository.js';
import { customerRepository } from '../repositories/customerRepository.js';
import { BusinessRuleError, NotFoundError, ValidationError } from '../shared/errors.js';
import { normalizePeruvianMobile } from '../shared/text.js';
import { zonedParts } from '../shared/time.js';

const round2 = (n) => Math.round(n * 100) / 100;
export const ORDER_STATUSES = ['registrado', 'confirmado', 'en_camino', 'entregado', 'cancelado'];

/** Agrupa ítems repetidos (mismo producto) sumando cantidades. */
function mergeItems(items) {
  const map = new Map();
  for (const it of items) {
    const id = Number(it.productId);
    map.set(id, (map.get(id) || 0) + Number(it.quantity));
  }
  return [...map.entries()].map(([productId, quantity]) => ({ productId, quantity }));
}

export const orderService = {
  /**
   * Verifica stock y calcula importes con precios reales de MySQL.
   * @param {{productId:number, quantity:number}[]} items
   */
  async checkAvailability(items, db = getPool()) {
    const merged = mergeItems(items);
    const products = await productRepository.findByIds(merged.map((i) => i.productId), db);
    const byId = new Map(products.map((p) => [p.id, p]));
    const lines = merged.map(({ productId, quantity }) => {
      const p = byId.get(productId);
      if (!p) return { productId, quantity, found: false, ok: false };
      const ok = Number.isInteger(quantity) && quantity > 0 && quantity <= p.stock;
      return {
        productId,
        name: p.name,
        unitLabel: quantity === 1 ? p.unitLabel : p.unitLabelPlural,
        quantity,
        available: p.stock,
        unitPrice: p.price,
        subtotal: round2(p.price * quantity),
        found: true,
        ok,
      };
    });
    const allAvailable = lines.length > 0 && lines.every((l) => l.ok);
    const total = round2(lines.filter((l) => l.ok).reduce((s, l) => s + l.subtotal, 0));
    return { lines, allAvailable, total };
  },

  /** Valida y normaliza los datos de contacto exigidos para registrar un pedido. */
  validateCustomerData({ customerName, phone, address }) {
    const issues = [];
    const name = (customerName || '').trim().replace(/\s+/g, ' ');
    if (name.length < 3 || !/\p{L}/u.test(name)) issues.push('nombre completo');
    const normalizedPhone = normalizePeruvianMobile(phone);
    if (!normalizedPhone) issues.push('número de celular válido (9 dígitos que empiecen con 9)');
    const addr = (address || '').trim().replace(/\s+/g, ' ');
    if (addr.length < 8) issues.push('dirección de entrega completa');
    if (issues.length) throw new ValidationError(`Faltan o son inválidos: ${issues.join(', ')}`, { issues });
    return { customerName: name, phone: normalizedPhone, address: addr };
  },

  /**
   * Registra el pedido de forma atómica:
   *  1) bloquea las filas de los productos (SELECT ... FOR UPDATE, en orden de id para evitar deadlocks),
   *  2) vuelve a validar stock dentro de la transacción,
   *  3) descuenta stock, inserta pedido y detalle, y actualiza los datos del cliente.
   * Es idempotente: el mismo borrador confirmado dos veces devuelve el mismo pedido.
   */
  async createOrder({ customer, conversationId, channel, draftId, customerName, phone, address, items }, db = getPool()) {
    const contact = this.validateCustomerData({ customerName, phone, address });
    const merged = mergeItems(items).sort((a, b) => a.productId - b.productId);
    if (!merged.length) throw new ValidationError('El pedido no tiene productos');

    const idempotencyKey = createHash('sha256')
      .update(JSON.stringify([customer.id, conversationId, draftId, merged, contact]))
      .digest('hex');

    const existing = await this.findByIdempotencyKey(idempotencyKey, db);
    if (existing) return { order: existing, duplicated: true };

    try {
      const order = await withTransaction(async (conn) => {
        const [rows] = await conn.query('SELECT * FROM products WHERE id IN (?) AND active = 1 ORDER BY id FOR UPDATE', [
          merged.map((i) => i.productId),
        ]);
        const byId = new Map(rows.map((r) => [Number(r.id), mapProduct(r)]));
        const shortages = [];
        const lines = merged.map(({ productId, quantity }) => {
          const p = byId.get(productId);
          if (!p) throw new BusinessRuleError(`El producto ${productId} no existe o no está disponible`);
          if (quantity > p.stock) shortages.push({ productId, name: p.name, requested: quantity, available: p.stock });
          return { product: p, quantity, unitPrice: p.price, subtotal: round2(p.price * quantity) };
        });
        if (shortages.length) throw new BusinessRuleError('Stock insuficiente', { shortages });

        const total = round2(lines.reduce((s, l) => s + l.subtotal, 0));
        const [ins] = await conn.execute(
          `INSERT INTO orders (customer_id, conversation_id, channel, customer_name, phone, delivery_address, total, idempotency_key)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [customer.id, conversationId ?? null, channel, contact.customerName, contact.phone, contact.address, total, idempotencyKey],
        );
        const orderId = Number(ins.insertId);
        const ymd = zonedParts().isoDate.replace(/-/g, ''); // fecha de Lima, no UTC
        const code = `PED-${ymd}-${String(orderId).padStart(5, '0')}`;
        await conn.execute('UPDATE orders SET code = ? WHERE id = ?', [code, orderId]);

        for (const l of lines) {
          await conn.execute('UPDATE products SET stock = stock - ? WHERE id = ?', [l.quantity, l.product.id]);
          await conn.execute(
            'INSERT INTO order_items (order_id, product_id, product_name, quantity, unit_price, subtotal) VALUES (?, ?, ?, ?, ?, ?)',
            [orderId, l.product.id, l.product.name, l.quantity, l.unitPrice, l.subtotal],
          );
        }
        await customerRepository.updateContact(customer.id, { fullName: contact.customerName, phone: contact.phone, address: contact.address }, conn);
        return orderId;
      }, db);
      return { order: await this.findById(order, db), duplicated: false };
    } catch (err) {
      // Carrera entre dos confirmaciones idénticas: la segunda choca con la clave única → devolver la existente.
      if (err.code === 'ER_DUP_ENTRY') {
        const again = await this.findByIdempotencyKey(idempotencyKey, db);
        if (again) return { order: again, duplicated: true };
      }
      throw err;
    }
  },

  async findById(id, db = getPool()) {
    const [rows] = await db.execute('SELECT * FROM orders WHERE id = ?', [id]);
    return rows[0] ? this._hydrate(rows[0], db) : null;
  },

  async findByCode(code, db = getPool()) {
    const [rows] = await db.execute('SELECT * FROM orders WHERE code = ?', [code]);
    if (!rows[0]) throw new NotFoundError(`No existe el pedido ${code}`);
    return this._hydrate(rows[0], db);
  },

  async findByIdempotencyKey(key, db = getPool()) {
    const [rows] = await db.execute('SELECT * FROM orders WHERE idempotency_key = ?', [key]);
    return rows[0] ? this._hydrate(rows[0], db) : null;
  },

  async listByCustomer(customerId, { limit = 5 } = {}, db = getPool()) {
    const [rows] = await db.query('SELECT * FROM orders WHERE customer_id = ? ORDER BY id DESC LIMIT ?', [customerId, Number(limit)]);
    return Promise.all(rows.map((r) => this._hydrate(r, db)));
  },

  async list({ status, limit = 50 } = {}, db = getPool()) {
    const [rows] = status
      ? await db.query('SELECT * FROM orders WHERE status = ? ORDER BY id DESC LIMIT ?', [status, Number(limit)])
      : await db.query('SELECT * FROM orders ORDER BY id DESC LIMIT ?', [Number(limit)]);
    return Promise.all(rows.map((r) => this._hydrate(r, db)));
  },

  async updateStatus(code, status, db = getPool()) {
    if (!ORDER_STATUSES.includes(status)) throw new ValidationError(`Estado inválido. Valores: ${ORDER_STATUSES.join(', ')}`);
    const order = await this.findByCode(code, db);
    if (status === 'cancelado' && order.status !== 'cancelado') {
      // Al cancelar se devuelve el stock reservado.
      await withTransaction(async (conn) => {
        for (const it of order.items) await conn.execute('UPDATE products SET stock = stock + ? WHERE id = ?', [it.quantity, it.productId]);
        await conn.execute('UPDATE orders SET status = ? WHERE id = ?', [status, order.id]);
      }, db);
    } else {
      await db.execute('UPDATE orders SET status = ? WHERE id = ?', [status, order.id]);
    }
    return this.findByCode(code, db);
  },

  async _hydrate(r, db) {
    const [items] = await db.execute('SELECT * FROM order_items WHERE order_id = ? ORDER BY id', [r.id]);
    return {
      id: Number(r.id),
      code: r.code,
      customerId: Number(r.customer_id),
      conversationId: r.conversation_id ? Number(r.conversation_id) : null,
      channel: r.channel,
      customerName: r.customer_name,
      phone: r.phone,
      deliveryAddress: r.delivery_address,
      status: r.status,
      total: Number(r.total),
      createdAt: r.created_at,
      items: items.map((i) => ({
        productId: Number(i.product_id),
        productName: i.product_name,
        quantity: Number(i.quantity),
        unitPrice: Number(i.unit_price),
        subtotal: Number(i.subtotal),
      })),
    };
  },
};
