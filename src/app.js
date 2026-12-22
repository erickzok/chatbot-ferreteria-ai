// Fábrica de la aplicación Express (separada del arranque para poder probarla con supertest).
import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { pinoHttp } from 'pino-http';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { PRODUCT_IMAGES_DIR, PUBLIC_MEDIA_DIR } from './infrastructure/storage/mediaStore.js';
import { errorHandler, notFound, requestId, requireApiKey } from './http/middlewares.js';
import { healthRouter, productsRouter } from './http/routes/publicRoutes.js';
import { buildChatRouter } from './http/routes/chatRoutes.js';
import { adminRouter } from './http/routes/adminRoutes.js';
import { demoRouter } from './http/routes/demoRoutes.js';
import { messengerWebhookRouter } from './channels/messenger/webhookRouter.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // detrás de un proxy/túnel (ngrok, balanceador): IP real para el rate limit

  app.use(requestId);
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => req.id,
      autoLogging: { ignore: (req) => req.url.startsWith('/health') || req.url.startsWith('/static') || req.url.startsWith('/media') },
      customLogLevel: (_req, res, err) => (err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info'),
      serializers: { req: (req) => ({ method: req.method, url: req.url.split('?')[0], id: req.id }), res: (res) => ({ statusCode: res.statusCode }) },
    }),
  );
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          ...helmet.contentSecurityPolicy.getDefaultDirectives(),
          'img-src': ["'self'", 'data:', 'blob:'],
          'media-src': ["'self'", 'blob:'],
        },
      },
      crossOriginResourcePolicy: { policy: 'cross-origin' }, // Meta descarga las imágenes del carrusel
    }),
  );
  // Se conserva el cuerpo crudo: la firma del webhook de Meta se calcula sobre los bytes exactos recibidos.
  app.use(express.json({ limit: '25mb', verify: (req, _res, buf) => (req.rawBody = buf) }));
  app.use(express.urlencoded({ extended: false, limit: '1mb' }));

  // Archivos públicos: fotos referenciales del catálogo y audios/comprobantes generados.
  app.use('/static/products', express.static(PRODUCT_IMAGES_DIR, { maxAge: '7d', fallthrough: false }));
  app.use('/media', express.static(PUBLIC_MEDIA_DIR, { maxAge: '1d', fallthrough: false }));

  app.get('/', (_req, res) =>
    res.json({
      name: 'chatbot-ferreteria-ai',
      endpoints: ['/health', '/health/ready', '/webhooks/messenger', '/api/v1/chat', '/api/v1/products', '/api/v1/admin/*', env.DEMO_ENABLED ? '/demo' : null].filter(Boolean),
    }),
  );
  app.use('/health', healthRouter);
  app.use('/webhooks/messenger', rateLimit({ windowMs: 60_000, limit: 600, standardHeaders: 'draft-8', legacyHeaders: false }), messengerWebhookRouter);
  app.use('/api/v1/chat', rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: 'draft-8', legacyHeaders: false }), requireApiKey(env.CHAT_API_KEY), buildChatRouter('api'));
  app.use('/api/v1/products', productsRouter);
  app.use('/api/v1/admin', requireApiKey(env.ADMIN_API_KEY), adminRouter);
  if (env.DEMO_ENABLED) app.use('/demo', demoRouter);

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
