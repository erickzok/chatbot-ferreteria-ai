// API de chat independiente del canal: POST /api/v1/chat
// Acepta JSON ({ user_id, message, payload?, attachments?: [{ type, url | base64, mime_type }] })
// o multipart/form-data (user_id, message, payload, image, audio).
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { handleIncomingMessage } from '../../services/chatService.js';
import { ValidationError } from '../../shared/errors.js';
import { validate } from '../middlewares.js';

// Algunos clientes (curl, apps móviles) envían application/octet-stream: se infiere el tipo por la extensión.
const EXT_MIME = { mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', webm: 'audio/webm', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' };

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024, files: 2 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype === 'application/octet-stream') file.mimetype = EXT_MIME[file.originalname.split('.').pop()?.toLowerCase()] ?? file.mimetype;
    const expected = file.fieldname === 'image' ? /^image\// : /^(audio\/|video\/(webm|mp4))/;
    return expected.test(file.mimetype) ? cb(null, true) : cb(new ValidationError(`Tipo de archivo no permitido para "${file.fieldname}": ${file.mimetype}`));
  },
});

const attachmentSchema = z
  .object({
    type: z.enum(['image', 'audio']),
    url: z.string().url().optional(),
    base64: z.string().max(20_000_000).optional(),
    mime_type: z.string().optional(),
  })
  .refine((a) => a.url || a.base64, 'Cada adjunto requiere url o base64');

export const chatBodySchema = z
  .object({
    user_id: z.string().trim().min(1).max(100),
    message: z.string().max(4000).optional().default(''),
    payload: z.string().max(200).optional(),
    attachments: z.array(attachmentSchema).max(3).optional().default([]),
  });

/** Ejecuta el turno y devuelve la respuesta en JSON (URLs relativas para audio/imagen). */
export function chatHandler(channel) {
  return async (req, res) => {
    const files = req.files ?? {};
    const attachments = [
      ...req.body.attachments.map((a) => ({ type: a.type, url: a.url, base64: a.base64, mimeType: a.mime_type })),
      ...(files.image ?? []).map((f) => ({ type: 'image', buffer: f.buffer, mimeType: f.mimetype })),
      ...(files.audio ?? []).map((f) => ({ type: 'audio', buffer: f.buffer, mimeType: f.mimetype })),
    ];
    if (!req.body.message.trim() && !req.body.payload && !attachments.length) {
      throw new ValidationError('Envía un mensaje, un payload o un adjunto (imagen o audio)');
    }
    const { response, customerId, conversationId } = await handleIncomingMessage({
      channel,
      externalId: req.body.user_id,
      text: req.body.message,
      payload: req.body.payload ?? null,
      attachments,
    });
    res.json({
      reply: {
        text: response.text,
        components: response.components,
        audio: response.audio ? { url: response.audio.relativeUrl, mime_type: response.audio.mimeType } : null,
      },
      customer_id: customerId,
      conversation_id: conversationId,
      tools_used: response.toolsUsed ?? [],
    });
  };
}

/** multipart: los archivos llegan en req.files; los adjuntos por URL/base64 solo se aceptan en JSON. */
function normalizeMultipart(req, _res, next) {
  if (req.is('multipart/form-data')) req.body = { ...req.body, attachments: [] };
  next();
}

export function buildChatRouter(channel = 'api') {
  const router = Router();
  router.post(
    '/',
    upload.fields([{ name: 'image', maxCount: 1 }, { name: 'audio', maxCount: 1 }]),
    normalizeMultipart,
    validate({ body: chatBodySchema }),
    chatHandler(channel),
  );
  return router;
}
