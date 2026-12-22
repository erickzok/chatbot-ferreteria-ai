// Cliente mínimo de la Graph API de Meta para la Messenger Platform (Send API, adjuntos, perfil).
import { readFile } from 'node:fs/promises';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { ExternalServiceError } from '../../shared/errors.js';

const base = () => `https://graph.facebook.com/${env.META_GRAPH_VERSION}`;
const authHeader = () => ({ Authorization: `Bearer ${env.META_PAGE_ACCESS_TOKEN}` });

async function call(path, { method = 'GET', body, form, retries = 2 } = {}) {
  for (let attempt = 0; ; attempt += 1) {
    const res = await fetch(`${base()}${path}`, {
      method,
      headers: form ? authHeader() : { ...authHeader(), 'Content-Type': 'application/json' },
      body: form ?? (body ? JSON.stringify(body) : undefined),
      signal: AbortSignal.timeout(20_000),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) return data;
    const err = data.error ?? {};
    // Reintento con backoff solo para errores transitorios (límites de tasa o 5xx).
    const transient = res.status >= 500 || [1, 2, 4, 17, 32, 613].includes(err.code);
    if (transient && attempt < retries) {
      await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
      continue;
    }
    logger.error({ status: res.status, code: err.code, subcode: err.error_subcode, message: err.message, path }, 'Error de la Graph API');
    throw new ExternalServiceError('meta-graph', `${err.code ?? res.status}: ${err.message ?? 'error desconocido'}`);
  }
}

export const graphApi = {
  /** Envía un mensaje (texto, plantilla o adjunto) a un PSID dentro de la ventana de 24 h. */
  sendMessage(psid, message, messagingType = 'RESPONSE') {
    return call('/me/messages', { method: 'POST', body: { recipient: { id: psid }, messaging_type: messagingType, message } });
  },

  /** Indicadores: mark_seen, typing_on, typing_off. */
  senderAction(psid, action) {
    return call('/me/messages', { method: 'POST', body: { recipient: { id: psid }, sender_action: action }, retries: 0 }).catch(() => null);
  },

  /**
   * Sube un archivo local como adjunto y devuelve su attachment_id.
   * Los adjuntos reutilizables (fotos de productos) se suben una sola vez y se cachean en MySQL.
   */
  async uploadAttachment(filePath, { type, mimeType, reusable = false }) {
    const form = new FormData();
    form.append('message', JSON.stringify({ attachment: { type, payload: { is_reusable: reusable } } }));
    form.append('filedata', new Blob([await readFile(filePath)], { type: mimeType }), filePath.split(/[\\/]/).pop());
    const data = await call('/me/message_attachments', { method: 'POST', form });
    return data.attachment_id;
  },

  /** Nombre del perfil del cliente (requiere permisos de la página; se usa solo para personalizar). */
  async getProfile(psid) {
    try {
      return await call(`/${psid}?fields=first_name,last_name`, { retries: 0 });
    } catch {
      return null;
    }
  },

  /** Configura el perfil de Messenger de la página: botón Empezar, saludo y menú persistente. */
  setMessengerProfile(profile) {
    return call('/me/messenger_profile', { method: 'POST', body: profile });
  },

  getMessengerProfile(fields) {
    return call(`/me/messenger_profile?fields=${fields}`);
  },
};
