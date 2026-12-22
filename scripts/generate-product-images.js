// Genera (una sola vez) las fotos referenciales del catálogo con el modelo de imágenes de OpenAI.
// Uso: npm run images:generate [-- --force]   → assets/products/<imagen>.jpg
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PRODUCTS } from '../src/data/catalog.js';
import { generateImage } from '../src/infrastructure/openai/media.js';

const force = process.argv.includes('--force');
const dir = path.resolve('assets/products');
await mkdir(dir, { recursive: true });

const style = 'Fotografía de producto para catálogo de ferretería, fondo blanco limpio, iluminación de estudio suave, ' +
  'producto centrado y completo, sin texto superpuesto, sin marcas de agua, realista.';

await Promise.all(PRODUCTS.map(async (p, i) => {
  const file = path.join(dir, p.imageFile);
  if (existsSync(file) && !force) return console.log(`= ${p.imageFile} (ya existe)`);
  await new Promise((r) => setTimeout(r, i * 400)); // escalonar solicitudes
  const buffer = await generateImage(`${style} Producto: ${p.name}. ${p.description}`);
  await writeFile(file, buffer);
  console.log(`✓ ${p.imageFile} (${Math.round(buffer.length / 1024)} KB)`);
}));
