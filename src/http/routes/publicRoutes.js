// Rutas públicas: salud del servicio y catálogo (solo lectura).
import { Router } from 'express';
import { getPool } from '../../infrastructure/mysql/pool.js';
import { getMilvus } from '../../infrastructure/milvus/client.js';
import { catalogService } from '../../services/catalogService.js';
import { messengerEnabled } from '../../config/env.js';

export const healthRouter = Router();

/** Liveness: el proceso responde. */
healthRouter.get('/', (_req, res) => res.json({ status: 'ok', uptime_s: Math.round(process.uptime()) }));

/** Readiness: dependencias disponibles (MySQL y Milvus). */
healthRouter.get('/ready', async (_req, res) => {
  const checks = {};
  await Promise.all([
    getPool().query('SELECT 1').then(() => (checks.mysql = 'ok')).catch((e) => (checks.mysql = `error: ${e.code ?? e.message}`)),
    getMilvus().checkHealth().then((h) => (checks.milvus = h.isHealthy ? 'ok' : 'unhealthy')).catch((e) => (checks.milvus = `error: ${e.message}`)),
  ]);
  checks.messenger = messengerEnabled ? 'configurado' : 'sin configurar';
  const ok = checks.mysql === 'ok' && checks.milvus === 'ok';
  res.status(ok ? 200 : 503).json({ status: ok ? 'ready' : 'degraded', checks });
});

export const productsRouter = Router();
productsRouter.get('/', async (_req, res) => res.json({ data: await catalogService.listAll() }));
