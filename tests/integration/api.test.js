// Pruebas de la capa HTTP (supertest): salud, autenticación, validación, formato de errores y webhook de Meta.
import { createHmac } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { closePool } from '../../src/infrastructure/mysql/pool.js';
import { closeMilvus } from '../../src/infrastructure/milvus/client.js';
import { env } from '../../src/config/env.js';
import { prepareTestDatabase } from '../helpers/db.js';

let app;
beforeAll(async () => {
  await prepareTestDatabase();
  app = createApp();
});
afterAll(async () => Promise.all([closePool(), closeMilvus()]));

describe('salud', () => {
  it('GET /health responde ok', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.headers['x-request-id']).toBeTruthy();
  });

  it('GET /health/ready verifica MySQL y Milvus', async () => {
    const res = await request(app).get('/health/ready');
    expect(res.body.checks.mysql).toBe('ok');
    expect(res.body.checks.milvus).toBe('ok');
  });
});

describe('seguridad y validación', () => {
  it('rechaza el chat sin API key (401) con formato de error uniforme', async () => {
    const res = await request(app).post('/api/v1/chat').send({ user_id: 'x', message: 'hola' });
    expect(res.status).toBe(401);
    expect(res.body.error).toMatchObject({ code: 'UNAUTHORIZED' });
    expect(res.body.error.requestId).toBeTruthy();
  });

  it('valida el cuerpo del chat (400) antes de llamar al modelo', async () => {
    const res = await request(app).post('/api/v1/chat').set('X-API-Key', env.CHAT_API_KEY).send({ message: 'sin usuario' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details[0].campo).toBe('user_id');
  });

  it('rechaza un mensaje vacío', async () => {
    const res = await request(app).post('/api/v1/chat').set('X-API-Key', env.CHAT_API_KEY).send({ user_id: 'x', message: '   ' });
    expect(res.status).toBe(400);
  });

  it('JSON mal formado → 400', async () => {
    const res = await request(app).post('/api/v1/chat').set('X-API-Key', env.CHAT_API_KEY).set('Content-Type', 'application/json').send('{malo');
    expect(res.status).toBe(400);
  });

  it('las rutas de administración exigen API key', async () => {
    expect((await request(app).get('/api/v1/admin/orders')).status).toBe(401);
    const ok = await request(app).get('/api/v1/admin/orders').set('X-API-Key', env.ADMIN_API_KEY);
    expect(ok.status).toBe(200);
    expect(Array.isArray(ok.body.data)).toBe(true);
  });

  it('ruta inexistente → 404 JSON', async () => {
    const res = await request(app).get('/no-existe');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('el catálogo público devuelve los 10 productos con precio y stock', async () => {
    const res = await request(app).get('/api/v1/products');
    expect(res.body.data).toHaveLength(10);
    expect(res.body.data[0]).toHaveProperty('precio');
  });
});

describe('webhook de Messenger', () => {
  it('verifica la suscripción con el token correcto', async () => {
    const res = await request(app).get('/webhooks/messenger').query({ 'hub.mode': 'subscribe', 'hub.verify_token': env.META_VERIFY_TOKEN, 'hub.challenge': '12345' });
    expect(res.status).toBe(200);
    expect(res.text).toBe('12345');
  });

  it('rechaza la verificación con token incorrecto', async () => {
    const res = await request(app).get('/webhooks/messenger').query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'malo', 'hub.challenge': '1' });
    expect(res.status).toBe(403);
  });

  it('rechaza eventos sin firma válida (401)', async () => {
    const res = await request(app).post('/webhooks/messenger').set('X-Hub-Signature-256', 'sha256=deadbeef').send({ object: 'page', entry: [] });
    expect(res.status).toBe(401);
  });

  it('acepta eventos firmados y responde 200 de inmediato', async () => {
    const body = JSON.stringify({ object: 'page', entry: [] });
    const signature = `sha256=${createHmac('sha256', env.META_APP_SECRET).update(body).digest('hex')}`;
    const res = await request(app).post('/webhooks/messenger').set('Content-Type', 'application/json').set('X-Hub-Signature-256', signature).send(body);
    expect(res.status).toBe(200);
    expect(res.text).toBe('EVENT_RECEIVED');
  });
});
