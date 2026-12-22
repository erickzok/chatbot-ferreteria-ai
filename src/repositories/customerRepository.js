// Clientes: identidad por canal (PSID de Messenger, id de API) y datos de contacto para pedidos.
import { getPool } from '../infrastructure/mysql/pool.js';

const map = (r) =>
  r && {
    id: Number(r.id),
    channel: r.channel,
    externalId: r.external_id,
    displayName: r.display_name,
    fullName: r.full_name,
    phone: r.phone,
    address: r.address,
    preferredReplyFormat: r.preferred_reply_format,
    firstSeenAt: r.first_seen_at,
    lastSeenAt: r.last_seen_at,
    lastInboundAt: r.last_inbound_at,
  };

export const customerRepository = {
  /**
   * Obtiene el cliente o lo crea si es su primer contacto.
   * @returns {Promise<{ customer: ReturnType<typeof map>, isNew: boolean }>}
   */
  async findOrCreate(channel, externalId, displayName = null, db = getPool()) {
    const [res] = await db.execute(
      `INSERT INTO customers (channel, external_id, display_name, last_inbound_at)
       VALUES (?, ?, ?, CURRENT_TIMESTAMP(3))
       ON DUPLICATE KEY UPDATE last_seen_at = CURRENT_TIMESTAMP(3), last_inbound_at = CURRENT_TIMESTAMP(3),
                               display_name = COALESCE(VALUES(display_name), display_name)`,
      [channel, externalId, displayName],
    );
    // affectedRows = 1 → inserción nueva; 2 → fila existente actualizada.
    const isNew = res.affectedRows === 1;
    const [rows] = await db.execute('SELECT * FROM customers WHERE channel = ? AND external_id = ?', [channel, externalId]);
    return { customer: map(rows[0]), isNew };
  },

  async findById(id, db = getPool()) {
    const [rows] = await db.execute('SELECT * FROM customers WHERE id = ?', [id]);
    return map(rows[0]) || null;
  },

  async updateContact(id, { fullName, phone, address }, db = getPool()) {
    await db.execute(
      `UPDATE customers SET full_name = COALESCE(?, full_name), phone = COALESCE(?, phone), address = COALESCE(?, address)
       WHERE id = ?`,
      [fullName ?? null, phone ?? null, address ?? null, id],
    );
  },

  async setPreferredReplyFormat(id, format, db = getPool()) {
    await db.execute('UPDATE customers SET preferred_reply_format = ? WHERE id = ?', [format, id]);
  },

  async setDisplayName(id, displayName, db = getPool()) {
    await db.execute('UPDATE customers SET display_name = ? WHERE id = ?', [displayName, id]);
  },
};
