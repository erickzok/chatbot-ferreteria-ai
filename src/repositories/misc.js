// Repositorios pequeños: base de conocimiento (FAQ), consultas pendientes e idempotencia de eventos.
import { createHash } from 'node:crypto';
import { getPool } from '../infrastructure/mysql/pool.js';

export const hashText = (text) => createHash('sha256').update(text.trim().toLowerCase()).digest('hex');

const mapFaq = (r) => r && { id: Number(r.id), category: r.category, question: r.question, answer: r.answer, source: r.source, indexedAt: r.indexed_at };

export const faqRepository = {
  /** Inserta o actualiza por hash de la pregunta. Devuelve el id. */
  async upsert({ category, question, answer, source = 'seed' }, db = getPool()) {
    const hash = hashText(question);
    await db.execute(
      `INSERT INTO faqs (category, question, answer, source, content_hash) VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE category = VALUES(category), answer = VALUES(answer), indexed_at = NULL`,
      [category, question, answer, source, hash],
    );
    const [rows] = await db.execute('SELECT id FROM faqs WHERE content_hash = ?', [hash]);
    return Number(rows[0].id);
  },
  async listAll(db = getPool()) {
    const [rows] = await db.query('SELECT * FROM faqs ORDER BY id');
    return rows.map(mapFaq);
  },
  async listNotIndexed(db = getPool()) {
    const [rows] = await db.query('SELECT * FROM faqs WHERE indexed_at IS NULL ORDER BY id');
    return rows.map(mapFaq);
  },
  async markIndexed(ids, db = getPool()) {
    if (ids.length) await db.query('UPDATE faqs SET indexed_at = CURRENT_TIMESTAMP(3) WHERE id IN (?)', [ids]);
  },
};

const mapPending = (r) =>
  r && {
    id: Number(r.id),
    customerId: Number(r.customer_id),
    conversationId: r.conversation_id ? Number(r.conversation_id) : null,
    question: r.question,
    status: r.status,
    answer: r.answer,
    faqId: r.faq_id ? Number(r.faq_id) : null,
    deliveryError: r.delivery_error,
    createdAt: r.created_at,
    answeredAt: r.answered_at,
    notifiedAt: r.notified_at,
  };

export const pendingQuestionRepository = {
  async create({ customerId, conversationId, question }, db = getPool()) {
    const [res] = await db.execute('INSERT INTO pending_questions (customer_id, conversation_id, question) VALUES (?, ?, ?)', [
      customerId,
      conversationId ?? null,
      question,
    ]);
    return Number(res.insertId);
  },
  async findById(id, db = getPool()) {
    const [rows] = await db.execute('SELECT * FROM pending_questions WHERE id = ?', [id]);
    return mapPending(rows[0]) || null;
  },
  async list({ status } = {}, db = getPool()) {
    const [rows] = status
      ? await db.execute('SELECT * FROM pending_questions WHERE status = ? ORDER BY id DESC', [status])
      : await db.query('SELECT * FROM pending_questions ORDER BY id DESC LIMIT 200');
    return rows.map(mapPending);
  },
  async markAnswered(id, { answer, faqId }, db = getPool()) {
    await db.execute(
      `UPDATE pending_questions SET status = 'respondida', answer = ?, faq_id = ?, answered_at = CURRENT_TIMESTAMP(3) WHERE id = ?`,
      [answer, faqId ?? null, id],
    );
  },
  async markNotified(id, db = getPool()) {
    await db.execute(`UPDATE pending_questions SET status = 'notificada', notified_at = CURRENT_TIMESTAMP(3), delivery_error = NULL WHERE id = ?`, [id]);
  },
  async markDeliveryFailed(id, error, db = getPool()) {
    await db.execute(`UPDATE pending_questions SET status = 'no_entregada', delivery_error = ? WHERE id = ?`, [String(error).slice(0, 500), id]);
  },
};

export const eventRepository = {
  /** Registra el evento; devuelve false si ya se había procesado (reintento de Meta). */
  async markProcessed(eventKey, channel, db = getPool()) {
    const [res] = await db.execute('INSERT IGNORE INTO processed_events (event_key, channel) VALUES (?, ?)', [eventKey.slice(0, 191), channel]);
    return res.affectedRows === 1;
  },
};
