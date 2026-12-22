// Almacenamiento local de archivos multimedia.
//   public/  → audios de respuesta y comprobantes generados (servidos en /media, Messenger los descarga)
//   private/ → audios e imágenes recibidos de clientes (auditoría; NO se exponen por HTTP)
// En producción se reemplaza por un bucket (S3/GCS) sin cambiar la interfaz.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { env } from '../../config/env.js';

const ROOT = path.resolve(env.MEDIA_DIR);
export const PUBLIC_MEDIA_DIR = path.join(ROOT, 'public');
const PRIVATE_DIR = path.join(ROOT, 'private');

/** URL absoluta si hay PUBLIC_BASE_URL (necesaria para que Meta descargue imágenes del carrusel). */
export const absoluteUrl = (relative) => (env.PUBLIC_BASE_URL ? `${env.PUBLIC_BASE_URL.replace(/\/$/, '')}${relative}` : relative);

/**
 * @param {Buffer} buffer
 * @param {{ ext: string, visibility?: 'public'|'private', prefix?: string, mimeType?: string }} opts
 */
export async function saveMedia(buffer, { ext, visibility = 'public', prefix = 'media', mimeType } = {}) {
  const dir = visibility === 'public' ? PUBLIC_MEDIA_DIR : PRIVATE_DIR;
  await mkdir(dir, { recursive: true });
  const fileName = `${prefix}-${Date.now()}-${randomUUID().slice(0, 8)}.${ext.replace(/^\./, '')}`;
  const absPath = path.join(dir, fileName);
  await writeFile(absPath, buffer);
  const relative = visibility === 'public' ? `/media/${fileName}` : null;
  return { fileName, absPath, visibility, mimeType, relativeUrl: relative, url: relative ? absoluteUrl(relative) : null };
}

/** URL pública de la foto referencial de un producto. */
export const productImageUrl = (imageFile) => (imageFile ? absoluteUrl(`/static/products/${imageFile}`) : null);
export const PRODUCT_IMAGES_DIR = path.resolve('assets/products');
