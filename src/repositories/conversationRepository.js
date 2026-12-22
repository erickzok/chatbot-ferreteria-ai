// Conversaciones (sesiones). Cada una tiene su thread_id de LangGraph; tras N horas de inactividad se abre otra
// y la memoria de largo plazo (Store + resumen anterior) da continuidad entre sesiones.
import { getPool } from '../infrastructure/mysql/pool.js';

const map = (r) =>
  r && {
    id: Number(r.id),
    customerId: Number(r.customer_id),
    threadId: r.thread_id,
    status: r.status,
    summary: r.summary,
    startedAt: r.started_at,
    lastMessageAt: r.last_message_at,
  };

export const conversationRepository = {
  /**
   * Devuelve la conversación activa del cliente o abre una nueva si no hay o si venció por inactividad.
   * @returns {Promise<{ conversation: ReturnType<typeof map>, isNewConversation: boolean, previousSummary: string|null }>}
   */
  async getOrOpen(customer, idleHours, db = getPool()) {
    const [rows] = await db.execute(
      `SELECT * FROM conversations WHERE customer_id = ? AND status = 'active' ORDER BY id DESC LIMIT 1`,
      [customer.id],
    );
    const active = map(rows[0]);
    const idleMs = idleHours * 3_600_000;
    if (active && Date.now() - new Date(active.lastMessageAt).getTime() < idleMs) {
      return { conversation: active, isNewConversation: false, previousSummary: null };
    }
    if (active) {
      await db.execute(`UPDATE conversations SET status = 'closed', closed_at = CURRENT_TIMESTAMP(3) WHERE id = ?`, [active.id]);
    }
    const [ins] = await db.execute(`INSERT INTO conversations (customer_id, thread_id) VALUES (?, '')`, [customer.id]);
    const id = Number(ins.insertId);
    const threadId = `${customer.channel}:${customer.externalId}:c${id}`;
    await db.execute('UPDATE conversations SET thread_id = ? WHERE id = ?', [threadId, id]);
    const [created] = await db.execute('SELECT * FROM conversations WHERE id = ?', [id]);
    return { conversation: map(created[0]), isNewConversation: true, previousSummary: active?.summary ?? null };
  },

  async touch(id, db = getPool()) {
    await db.execute('UPDATE conversations SET last_message_at = CURRENT_TIMESTAMP(3) WHERE id = ?', [id]);
  },

  async updateSummary(id, summary, db = getPool()) {
    await db.execute('UPDATE conversations SET summary = ? WHERE id = ?', [summary, id]);
  },

  async findById(id, db = getPool()) {
    const [rows] = await db.execute('SELECT * FROM conversations WHERE id = ?', [id]);
    return map(rows[0]) || null;
  },

  async findActiveByCustomer(customerId, db = getPool()) {
    const [rows] = await db.execute(
      `SELECT * FROM conversations WHERE customer_id = ? AND status = 'active' ORDER BY id DESC LIMIT 1`,
      [customerId],
    );
    return map(rows[0]) || null;
  },

  async listByCustomer(customerId, db = getPool()) {
    const [rows] = await db.execute('SELECT * FROM conversations WHERE customer_id = ? ORDER BY id DESC', [customerId]);
    return rows.map(map);
  },
};
