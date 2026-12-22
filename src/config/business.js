// Reglas fijas del negocio: textos obligatorios, horario de atención y feriados.
// Se centralizan aquí para que el prompt, las guardas y las pruebas usen exactamente los mismos valores.
import { env } from './env.js';

export const BUSINESS = Object.freeze({
  name: env.BUSINESS_NAME,
  timezone: 'America/Lima',
  currency: 'PEN',
  paymentMethods: ['transferencia', 'Yape', 'Plin'],
  delivery: true,
  // Lunes (1) a sábado (6), de 08:00 a 18:00 hora de Lima.
  schedule: { days: [1, 2, 3, 4, 5, 6], openHour: 8, closeHour: 18 },
});

/** Frases exigidas por el examen: se validan en código (no se confía solo en el modelo). */
export const PHRASES = Object.freeze({
  greeting: 'Hola, ¿en qué puedo ayudarte hoy?',
  noInformation:
    'Por ahora no cuento con la información que solicitas, pero la consultaré y te responderé en cuanto disponga de los datos necesarios.',
  noStock: 'No se tiene stock disponible de ese producto en este momento.',
  technicalError:
    'Disculpa, tuve un inconveniente técnico al procesar tu mensaje. ¿Podrías intentarlo nuevamente en unos segundos?',
});

/**
 * Feriados nacionales de Perú (Ley 31822 y modificatorias). Formato YYYY-MM-DD.
 * Configurables: el negocio no atiende en estas fechas.
 */
export const HOLIDAYS = new Set([
  // 2026
  '2026-01-01', '2026-04-02', '2026-04-03', '2026-05-01', '2026-06-07', '2026-06-29', '2026-07-23',
  '2026-07-28', '2026-07-29', '2026-08-06', '2026-08-30', '2026-10-08', '2026-11-01', '2026-12-08',
  '2026-12-09', '2026-12-25',
  // 2027
  '2027-01-01', '2027-03-25', '2027-03-26', '2027-05-01', '2027-06-07', '2027-06-29', '2027-07-23',
  '2027-07-28', '2027-07-29', '2027-08-06', '2027-08-30', '2027-10-08', '2027-11-01', '2027-12-08',
  '2027-12-09', '2027-12-25',
]);
