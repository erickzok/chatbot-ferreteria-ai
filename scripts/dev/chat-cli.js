// Conversación de prueba por consola contra el grafo real (sin HTTP).
// Uso: node scripts/dev/chat-cli.js <usuario> "mensaje 1" "mensaje 2" ...
// Para adjuntar: "img:ruta.jpg|texto opcional", "audio:ruta.mp3", "btn:PAYLOAD"
import { readFileSync } from 'node:fs';
import { handleIncomingMessage } from '../../src/services/chatService.js';
import { closePool } from '../../src/infrastructure/mysql/pool.js';
import { closeMilvus } from '../../src/infrastructure/milvus/client.js';

const [user = `cli-${Date.now()}`, ...messages] = process.argv.slice(2);
const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', mp3: 'audio/mpeg', mp4: 'audio/mp4', m4a: 'audio/mp4', webm: 'audio/webm', ogg: 'audio/ogg' };

for (const raw of messages) {
  const msg = { channel: 'api', externalId: user, text: raw };
  if (raw.startsWith('img:') || raw.startsWith('audio:')) {
    const [spec, text = ''] = raw.split('|');
    const [kind, file] = [spec.slice(0, spec.indexOf(':')), spec.slice(spec.indexOf(':') + 1)];
    msg.text = text;
    msg.attachments = [{ type: kind === 'img' ? 'image' : 'audio', buffer: readFileSync(file), mimeType: MIME[file.split('.').pop()] }];
  } else if (raw.startsWith('btn:')) {
    msg.text = '';
    msg.payload = raw.slice(4);
  }
  const t = Date.now();
  const { response } = await handleIncomingMessage(msg);
  console.log(`\n👤 ${raw}\n🤖 ${response.text}`);
  if (response.components?.length) console.log(`   [componentes: ${response.components.map((c) => c.type + (c.draftId ? `:${c.draftId}` : '')).join(', ')}]`);
  if (response.audio) console.log(`   [audio: ${response.audio.relativeUrl}]`);
  console.log(`   [herramientas: ${(response.toolsUsed ?? []).join(', ') || '—'} · ${Date.now() - t} ms]`);
}
await new Promise((r) => setTimeout(r, 1500)); // deja terminar la extracción de memorias en segundo plano
await Promise.all([closePool(), closeMilvus()]);
