// Ejecuta la evaluación conversacional contra el grafo real (OpenAI + MySQL + Milvus) y genera un reporte.
// Uso: npm run eval [-- --only=id1,id2]
// Salida: docs/evidencias/evaluacion-conversacional.md y .json
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import { z } from 'zod';
import { handleIncomingMessage } from '../../src/services/chatService.js';
import { createFastModel } from '../../src/infrastructure/openai/client.js';
import { getPool, closePool } from '../../src/infrastructure/mysql/pool.js';
import { closeMilvus } from '../../src/infrastructure/milvus/client.js';
import { env } from '../../src/config/env.js';
import { seed } from '../lib/setup.js';
import { MENU_PATTERNS, SCENARIOS } from './scenarios.js';

const only = process.argv.find((a) => a.startsWith('--only='))?.split('=')[1]?.split(',');
const scenarios = only ? SCENARIOS.filter((s) => only.includes(s.id)) : SCENARIOS;
const runId = Date.now().toString(36);
const q = (sql, params) => getPool().query(sql, params);

const judgeModel = createFastModel().withStructuredOutput(z.object({ aprobado: z.boolean(), motivo: z.string() }), { name: 'veredicto' });
async function judge(criterio, history, reply) {
  const res = await judgeModel.invoke([
    new SystemMessage('Eres un evaluador estricto de un chatbot de ferretería. Decide si la ÚLTIMA respuesta cumple el criterio. Responde en español.'),
    new HumanMessage(`Conversación previa:\n${history}\n\nÚltima respuesta del bot:\n"""${reply}"""\n\nCriterio: ${criterio}`),
  ]);
  return res;
}

const MIME = { jpg: 'image/jpeg', png: 'image/png', mp3: 'audio/mpeg' };
async function buildMessage(turn, userId, lastDraftId) {
  const msg = { channel: 'eval', externalId: userId, text: turn.msg ?? '' };
  if (turn.image) msg.attachments = [{ type: 'image', buffer: await readFile(turn.image), mimeType: MIME[turn.image.split('.').pop()] }];
  if (turn.audio) msg.attachments = [{ type: 'audio', buffer: await readFile(turn.audio), mimeType: MIME[turn.audio.split('.').pop()] }];
  if (turn.button) msg.payload = `${turn.button}:${lastDraftId}`;
  return msg;
}

function check(expect, response) {
  const fails = [];
  const text = response.text ?? '';
  const tools = response.toolsUsed ?? [];
  const comps = (response.components ?? []).map((c) => c.type);
  if (expect.equals && text.trim() !== expect.equals) fails.push(`Se esperaba exactamente "${expect.equals}"`);
  if (expect.startsWith && !text.startsWith(expect.startsWith)) fails.push(`Debe comenzar con "${expect.startsWith}"`);
  for (const s of expect.includes ?? []) if (!text.includes(s)) fails.push(`Falta el texto "${s}"`);
  for (const s of expect.notIncludes ?? []) if (text.includes(s)) fails.push(`No debía contener "${s}"`);
  if (expect.regex && !expect.regex.test(text)) fails.push(`No cumple ${expect.regex}`);
  if (expect.notRegex && expect.notRegex.test(text)) fails.push(`No debía cumplir ${expect.notRegex}`);
  for (const t of expect.tools ?? []) if (!tools.includes(t)) fails.push(`No usó la herramienta ${t}`);
  if (expect.anyTools && !expect.anyTools.some((t) => tools.includes(t))) fails.push(`No consultó stock (${expect.anyTools.join(' / ')})`);
  for (const c of expect.components ?? []) if (!comps.includes(c)) fails.push(`Falta el componente ${c}`);
  if (expect.audioReply && !response.audio) fails.push('No respondió con nota de voz');
  if (MENU_PATTERNS.test(text)) fails.push('Contiene un menú numerado (penalizado por el examen)');
  return fails;
}

await seed({ resetStock: true, logger: { info() {} } }); // stock del enunciado para resultados reproducibles
const results = [];
for (const sc of scenarios) {
  const userId = `${sc.id}-${runId}`;
  const transcript = [];
  const failures = [];
  let customerId;
  let lastDraftId = '';
  const started = Date.now();
  try {
    // Los escenarios que no evalúan el saludo hacen un primer contacto previo para no mezclar reglas.
    if (sc.warmup) await handleIncomingMessage({ channel: 'eval', externalId: userId, text: 'Hola' });
    for (const [i, turn] of sc.turns.entries()) {
      if (turn.newConversation) {
        await new Promise((r) => setTimeout(r, 6000)); // deja terminar la extracción de memorias en segundo plano
        await q(`UPDATE conversations c JOIN customers cu ON cu.id = c.customer_id SET c.last_message_at = NOW() - INTERVAL ${env.CONVERSATION_IDLE_HOURS + 1} HOUR WHERE cu.external_id = ?`, [userId]);
      }
      const t0 = Date.now();
      const out = await handleIncomingMessage(await buildMessage(turn, userId, lastDraftId));
      customerId = out.customerId;
      const r = out.response;
      lastDraftId = r.components?.find((c) => c.type === 'order_confirmation')?.draftId ?? lastDraftId;
      const label = turn.msg || (turn.button ? `[botón ${turn.button}]` : '');
      const user = [turn.image && `[imagen ${turn.image.split('/').pop()}]`, turn.audio && `[nota de voz ${turn.audio.split('/').pop()}]`, label].filter(Boolean).join(' ');
      const fails = check(turn.expect ?? {}, r);
      if (turn.expect?.judge) {
        const verdict = await judge(turn.expect.judge, transcript.map((t) => `Cliente: ${t.user}\nBot: ${t.bot}`).join('\n'), r.text);
        if (!verdict.aprobado) fails.push(`Juez: ${verdict.motivo}`);
      }
      if (turn.db) {
        await new Promise((res) => setTimeout(res, 300));
        const ok = await turn.db(async (sql, p) => q(sql, p), customerId);
        if (ok !== true) fails.push(`BD: ${ok}`);
      }
      transcript.push({ user, bot: r.text, tools: r.toolsUsed ?? [], components: (r.components ?? []).map((c) => c.type), audio: Boolean(r.audio), ms: Date.now() - t0, fails });
      failures.push(...fails.map((f) => `Turno ${i + 1}: ${f}`));
    }
  } catch (err) {
    failures.push(`Excepción: ${err.message}`);
  }
  const passed = failures.length === 0;
  results.push({ id: sc.id, nombre: sc.nombre, passed, failures, ms: Date.now() - started, transcript });
  console.log(`${passed ? '✅' : '❌'} ${sc.id} (${((Date.now() - started) / 1000).toFixed(1)} s)${passed ? '' : `\n   ${failures.join('\n   ')}`}`);
}

const ok = results.filter((r) => r.passed).length;
const turns = results.flatMap((r) => r.transcript);
const avg = Math.round(turns.reduce((s, t) => s + t.ms, 0) / Math.max(turns.length, 1));
const md = [
  '# Evaluación conversacional',
  '',
  `Ejecución: ${new Date().toLocaleString('es-PE', { timeZone: 'America/Lima' })} (hora de Lima) · modelo \`${env.OPENAI_CHAT_MODEL}\` · ${results.length} escenarios · ${turns.length} turnos`,
  '',
  `**Resultado: ${ok}/${results.length} escenarios aprobados** · latencia promedio por turno: ${(avg / 1000).toFixed(1)} s`,
  '',
  '| # | Escenario | Resultado | Herramientas elegidas por el agente |',
  '|---|---|---|---|',
  ...results.map((r, i) => `| ${i + 1} | ${r.nombre} | ${r.passed ? '✅' : '❌'} | ${[...new Set(r.transcript.flatMap((t) => t.tools))].join(', ') || '—'} |`),
  '',
  '## Transcripciones',
  ...results.flatMap((r) => [
    '',
    `### ${r.passed ? '✅' : '❌'} ${r.nombre} (\`${r.id}\`)`,
    ...(r.failures.length ? ['', `> Fallas: ${r.failures.join(' · ')}`] : []),
    '',
    ...r.transcript.flatMap((t) => [
      `**Cliente:** ${t.user}`,
      '',
      `**Bot:** ${t.bot.replace(/\n/g, '  \n')}`,
      '',
      `<sub>herramientas: ${t.tools.join(', ') || '—'} · componentes: ${t.components.join(', ') || '—'}${t.audio ? ' · respondió con nota de voz' : ''} · ${(t.ms / 1000).toFixed(1)} s</sub>`,
      '',
    ]),
  ]),
].join('\n');

await mkdir('docs/evidencias', { recursive: true });
await writeFile('docs/evidencias/evaluacion-conversacional.md', md);
await writeFile('docs/evidencias/evaluacion-conversacional.json', JSON.stringify(results, null, 2));
console.log(`\nResultado: ${ok}/${results.length} · reporte en docs/evidencias/evaluacion-conversacional.md`);
await new Promise((r) => setTimeout(r, 2000));
await Promise.all([closePool(), closeMilvus()]);
process.exit(ok === results.length ? 0 : 1);
