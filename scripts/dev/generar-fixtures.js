// Genera archivos de prueba multimodal (tests/fixtures): lista de compras manuscrita, foto de herramienta y notas de voz.
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { generateImage, synthesizeSpeech } from '../../src/infrastructure/openai/media.js';
import { openai } from '../../src/infrastructure/openai/client.js';

await mkdir('tests/fixtures', { recursive: true });
const jobs = [
  ['tests/fixtures/lista-compras.jpg', () => generateImage('Foto realista tomada con celular de una hoja de cuaderno cuadriculado sobre una mesa de madera, con una lista de compras escrita a mano con lapicero azul, letra legible en español: "Lista ferretería: 2 cajas de clavos de 2 pulgadas, 1 galón de pintura blanca, 2 brochas". Sin otros textos.', { size: '1024x1024' })],
  ['tests/fixtures/foto-llave.jpg', () => generateImage('Foto realista tomada con celular de una llave stillson (llave para tubos) metálica roja usada, apoyada sobre un tubo de metal en un baño, iluminación natural. Sin texto.', { size: '1024x1024' })],
];
for (const [file, job] of jobs) if (!existsSync(file)) { await writeFile(file, await job()); console.log('✓', file); }

const voice = async (file, text) => {
  if (existsSync(file)) return;
  const res = await openai.audio.speech.create({ model: 'gpt-4o-mini-tts', voice: 'ash', input: text, instructions: 'Eres un cliente peruano hablando por nota de voz, tono casual y natural.', response_format: 'mp3' });
  await writeFile(file, Buffer.from(await res.arrayBuffer()));
  console.log('✓', file);
};
await voice('tests/fixtures/audio-pedido.mp3', 'Hola, buenas. Quisiera saber si tienen focos LED y guantes de seguridad. Necesito dos focos y un par de guantes.');
await voice('tests/fixtures/audio-confirmacion.mp3', 'Sí, perfecto, confírmalo por favor.');
