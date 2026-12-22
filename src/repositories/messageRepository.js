// Historial legible de mensajes (auditoría, panel de administración y reportes).
// Es independiente del checkpointer: el checkpointer guarda el ESTADO del grafo; esta tabla guarda QUÉ se dijo.
import { getPool } from '../infrastructure/mysql/pool.js';

export const messageRepository = {
  /**
   * @param {{ conversationId: number, direction: 'inbound'|'outbound', role: string, contentType?: string,
   *           content?: string|null, mediaUrl?: string|null, payload?: object|null, externalId?: string|null }} m
   */
  async add(m, db = getPool()) {
    const [res] = await db.execute(
      `INSERT INTO messages (conversation_id, direction, role, content_type, content, media_url, payload, external_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        m.conversationId,
        m.direction,
        m.role,
        m.contentType ?? 'text',
        m.content ?? null,
        m.mediaUrl ?? null,
        m.payload ? JSON.stringify(m.payload) : null,
        m.externalId ?? null,
      ],
    );
    return Number(res.insertId);
  },

  async listByConversation(conversationId, { limit = 200 } = {}, db = getPool()) {
    const [rows] = await db.query(
      `SELECT id, direction, role, content_type, content, media_url, payload, external_id, created_at
       FROM messages WHERE conversation_id = ? ORDER BY id ASC LIMIT ?`,
      [conversationId, Number(limit)],
    );
    return rows.map((r) => ({
      id: Number(r.id),
      direction: r.direction,
      role: r.role,
      contentType: r.content_type,
      content: r.content,
      mediaUrl: r.media_url,
      payload: r.payload,
      externalId: r.external_id,
      createdAt: r.created_at,
    }));
  },
};
