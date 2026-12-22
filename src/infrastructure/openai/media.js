// Capacidades multimodales de OpenAI: transcripción de audio, síntesis de voz (TTS), visión y generación de imágenes.
import { toFile } from 'openai';
import { env } from '../../config/env.js';
import { BUSINESS } from '../../config/business.js';
import { ExternalServiceError } from '../../shared/errors.js';
import { openai } from './client.js';

// Vocabulario del rubro: mejora la precisión de la transcripción en nombres de productos y marcas.
const TRANSCRIPTION_PROMPT =
  'Conversación con una ferretería en Perú. Vocabulario: cemento Portland tipo I, fierro corrugado, varilla, clavos de acero, ' +
  'pintura látex, brocha, taladro percutor Truper, cinta métrica, wincha, llave Stillson, guantes de nitrilo, foco LED E27, ' +
  'Yape, Plin, delivery, soles.';

const MIME_EXT = {
  'audio/mp4': 'mp4', 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/aac': 'm4a', 'audio/x-m4a': 'm4a', 'audio/m4a': 'm4a',
  'audio/ogg': 'ogg', 'audio/webm': 'webm', 'video/webm': 'webm', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'video/mp4': 'mp4',
};

/** Transcribe un audio (Buffer) a texto en español. */
export async function transcribeAudio(buffer, mimeType = 'audio/mp4') {
  const base = (mimeType || '').split(';')[0].trim().toLowerCase();
  const ext = MIME_EXT[base] || 'mp4';
  try {
    const file = await toFile(buffer, `audio.${ext}`, { type: base || 'audio/mp4' });
    const res = await openai.audio.transcriptions.create({
      model: env.OPENAI_TRANSCRIBE_MODEL,
      file,
      language: 'es',
      prompt: TRANSCRIPTION_PROMPT,
    });
    return (res.text || '').trim();
  } catch (err) {
    throw new ExternalServiceError('openai-transcription', err.message, err);
  }
}

/** Convierte texto en voz (MP3). */
export async function synthesizeSpeech(text) {
  try {
    const res = await openai.audio.speech.create({
      model: env.OPENAI_TTS_MODEL,
      voice: env.OPENAI_TTS_VOICE,
      input: text.slice(0, 4000),
      instructions:
        `Eres un asesor amable de ${BUSINESS.name}, una ferretería de Lima. Habla en español latinoamericano neutro, ` +
        'con tono cálido, claro y a ritmo natural. Pronuncia los montos en soles de forma natural.',
      response_format: 'mp3',
    });
    return Buffer.from(await res.arrayBuffer());
  } catch (err) {
    throw new ExternalServiceError('openai-tts', err.message, err);
  }
}

const IMAGE_ANALYSIS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['tipo', 'descripcion', 'texto_visible', 'productos_mencionados'],
  properties: {
    tipo: {
      type: 'string',
      enum: ['producto', 'lista_de_compras', 'espacio_u_obra', 'comprobante_o_pago', 'otro'],
      description: 'Qué muestra principalmente la imagen.',
    },
    descripcion: { type: 'string', description: 'Descripción objetiva y breve de lo que se ve (máx. 60 palabras).' },
    texto_visible: { type: 'string', description: 'Transcripción literal de cualquier texto legible (listas, etiquetas). Vacío si no hay.' },
    productos_mencionados: {
      type: 'array',
      description: 'Productos de ferretería visibles o escritos, con la cantidad si aparece.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['producto', 'cantidad'],
        properties: {
          producto: { type: 'string' },
          cantidad: { type: ['integer', 'null'] },
        },
      },
    },
  },
};

/**
 * Analiza una imagen enviada por el cliente y devuelve una descripción estructurada.
 * Se guarda como texto en el historial (no se arrastra la imagen en base64 por toda la conversación).
 */
export async function analyzeImage(buffer, mimeType = 'image/jpeg', userText = '') {
  const dataUrl = `data:${mimeType};base64,${buffer.toString('base64')}`;
  try {
    const res = await openai.responses.create({
      model: env.OPENAI_CHAT_MODEL,
      reasoning: { effort: 'low' },
      input: [
        {
          role: 'system',
          content:
            'Analizas imágenes que los clientes envían a una ferretería. Sé objetivo: describe solo lo que realmente se ve, ' +
            'no inventes marcas, medidas ni cantidades. Si hay una lista escrita a mano, transcríbela con cuidado.',
        },
        {
          role: 'user',
          content: [
            { type: 'input_text', text: userText ? `Mensaje del cliente junto a la imagen: "${userText}"` : 'El cliente envió esta imagen.' },
            { type: 'input_image', image_url: dataUrl, detail: 'auto' },
          ],
        },
      ],
      text: { format: { type: 'json_schema', name: 'analisis_imagen', strict: true, schema: IMAGE_ANALYSIS_SCHEMA } },
    });
    return JSON.parse(res.output_text);
  } catch (err) {
    throw new ExternalServiceError('openai-vision', err.message, err);
  }
}

/** Genera una imagen (usado una sola vez para las fotos referenciales del catálogo). */
export async function generateImage(prompt, { size = '1536x1024', quality = 'low' } = {}) {
  const res = await openai.images.generate({
    model: env.OPENAI_IMAGE_MODEL,
    prompt,
    size,
    quality,
    output_format: 'jpeg',
    output_compression: 82,
  });
  return Buffer.from(res.data[0].b64_json, 'base64');
}
