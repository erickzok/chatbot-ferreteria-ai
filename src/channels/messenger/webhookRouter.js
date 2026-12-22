// Endpoints del webhook de Messenger:
//   GET  /webhooks/messenger → verificación de la suscripción (hub.challenge)
//   POST /webhooks/messenger → eventos: se valida la firma, se responde 200 de inmediato y se procesa en segundo plano
import { Router } from 'express';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { ForbiddenError, UnauthorizedError } from '../../shared/errors.js';
import { isValidSignature, parseWebhookEvents } from './webhookParser.js';
import { enqueueMessengerEvent } from './messengerChannel.js';

export const messengerWebhookRouter = Router();

messengerWebhookRouter.get('/', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  if (mode === 'subscribe' && env.META_VERIFY_TOKEN && token === env.META_VERIFY_TOKEN) {
    logger.info('Webhook de Messenger verificado por Meta');
    return res.status(200).type('text/plain').send(String(challenge));
  }
  throw new ForbiddenError('Token de verificación inválido');
});

messengerWebhookRouter.post('/', async (req, res) => {
  if (!isValidSignature(req.rawBody, req.get('x-hub-signature-256'), env.META_APP_SECRET)) {
    throw new UnauthorizedError('Firma del webhook inválida');
  }
  // Meta reintenta si no recibe 200 en pocos segundos: se confirma primero y se procesa después.
  res.status(200).send('EVENT_RECEIVED');
  for (const event of parseWebhookEvents(req.body)) {
    enqueueMessengerEvent(event).catch((err) => logger.error({ err: err.message }, 'No se pudo encolar el evento de Messenger'));
  }
});
