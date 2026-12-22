// Logger estructurado (JSON) con pino. Se redactan secretos y datos personales para no filtrarlos en los logs.
import pino from 'pino';
import { env } from './env.js';

export const logger = pino({
  level: env.NODE_ENV === 'test' ? 'silent' : env.LOG_LEVEL,
  base: { service: 'chatbot-ferreteria' },
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers["x-api-key"]',
      'req.headers["x-hub-signature-256"]',
      '*.access_token',
      '*.phone',
      '*.celular',
      '*.address',
      '*.direccion',
    ],
    censor: '[oculto]',
  },
  transport:
    env.NODE_ENV === 'development'
      ? { target: 'pino-pretty', options: { colorize: true, translateTime: 'SYS:HH:MM:ss', ignore: 'pid,hostname,service' } }
      : undefined,
});
