// Catálogo de productos. MySQL es la fuente de verdad de precio y stock.
import { getPool } from '../infrastructure/mysql/pool.js';

export const mapProduct = (r) =>
  r && {
    id: Number(r.id),
    sku: r.sku,
    name: r.name,
    description: r.description,
    unitLabel: r.unit_label,
    unitLabelPlural: r.unit_label_plural,
    searchTerms: r.search_terms,
    price: Number(r.price),
    stock: Number(r.stock),
    imageFile: r.image_file,
    messengerAttachmentId: r.messenger_attachment_id,
    active: Boolean(r.active),
  };

export const productRepository = {
  async listActive(db = getPool()) {
    const [rows] = await db.query('SELECT * FROM products WHERE active = 1 ORDER BY id');
    return rows.map(mapProduct);
  },

  async findByIds(ids, db = getPool()) {
    if (!ids.length) return [];
    const [rows] = await db.query('SELECT * FROM products WHERE id IN (?) AND active = 1', [ids]);
    return rows.map(mapProduct);
  },

  async findById(id, db = getPool()) {
    const [rows] = await db.execute('SELECT * FROM products WHERE id = ?', [id]);
    return mapProduct(rows[0]) || null;
  },

  async setMessengerAttachmentId(id, attachmentId, db = getPool()) {
    await db.execute('UPDATE products SET messenger_attachment_id = ? WHERE id = ?', [attachmentId, id]);
  },
};
