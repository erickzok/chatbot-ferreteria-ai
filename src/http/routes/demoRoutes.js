// Demo web (solo si DEMO_ENABLED=true): página de chat para probar el bot sin Messenger, con micrófono e imágenes.
//   GET  /demo           → página estática
//   POST /demo/chat      → mismo flujo que /api/v1/chat, canal "web" (sin API key, con límite de tasa)
//   GET  /demo/updates   → mensajes proactivos (respuestas a consultas pendientes, cambios de estado de pedidos)
import path from 'node:path';
import express, { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { getPool } from '../../infrastructure/mysql/pool.js';
import { buildChatRouter } from './chatRoutes.js';
import { validate } from '../middlewares.js';

export const demoRouter = Router();

demoRouter.use('/', express.static(path.resolve('public/demo'), { index: 'index.html' }));
demoRouter.use('/chat', rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false }), buildChatRouter('web'));

demoRouter.get(
  '/updates',
  validate({ query: z.object({ user_id: z.string().min(1).max(100), after_id: z.coerce.number().int().min(0).default(0) }) }),
  async (req, res) => {
    const { user_id: userId, after_id: afterId } = req.validatedQuery;
    const [rows] = await getPool().execute(
      `SELECT m.id, m.content, m.created_at FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
       JOIN customers cu ON cu.id = c.customer_id
       WHERE cu.channel = 'web' AND cu.external_id = ? AND m.id > ? AND m.direction = 'outbound'
         AND JSON_EXTRACT(m.payload, '$.proactive') = true
       ORDER BY m.id ASC LIMIT 20`,
      [userId, afterId],
    );
    res.json({ data: rows.map((r) => ({ id: Number(r.id), text: r.content, createdAt: r.created_at })) });
  },
);
