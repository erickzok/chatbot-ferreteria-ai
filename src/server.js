// Punto de entrada: levanta el servidor HTTP y gestiona el apagado ordenado.
import { env, messengerEnabled } from './config/env.js';
import { logger } from './config/logger.js';
import { createApp } from './app.js';
import { ensureCollections, closeMilvus } from './infrastructure/milvus/client.js';
import { closePool } from './infrastructure/mysql/pool.js';
import { messengerQueue } from './channels/messenger/messengerChannel.js';

process.on('unhandledRejection', (reason) => logger.error({ err: reason?.message ?? reason }, 'Promesa rechazada sin manejar'));
process.on('uncaughtException', (err) => {
  logger.fatal({ err: err.message, stack: err.stack }, 'Excepción no controlada');
  process.exit(1);
});

await ensureCollections(logger); // idempotente: asegura que las colecciones de Milvus existan y estén cargadas

const server = createApp().listen(env.PORT, () => {
  logger.info({ port: env.PORT, messenger: messengerEnabled ? 'activo' : 'sin configurar', model: env.OPENAI_CHAT_MODEL, demo: env.DEMO_ENABLED }, 'Servidor iniciado');
});
server.keepAliveTimeout = 65_000; // mayor que el del balanceador/túnel para evitar cortes 502

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'Apagando: se dejan de aceptar conexiones y se terminan los mensajes en curso');
  const force = setTimeout(() => process.exit(1), 20_000).unref();
  server.close();
  await messengerQueue.drain(); // termina de responder a los clientes que ya estaban siendo atendidos
  await Promise.allSettled([closePool(), closeMilvus()]);
  clearTimeout(force);
  process.exit(0);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
