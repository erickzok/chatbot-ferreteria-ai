// Utilidades de fecha/hora en la zona del negocio (America/Lima) y cálculo del estado de atención.
import { BUSINESS, HOLIDAYS } from '../config/business.js';

const DAY_NAMES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

/** Descompone una fecha en sus partes según la zona horaria del negocio. */
export function zonedParts(date = new Date(), timeZone = BUSINESS.timezone) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false, weekday: 'short',
  });
  const p = Object.fromEntries(fmt.formatToParts(date).map((x) => [x.type, x.value]));
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
  const hour = Number(p.hour) % 24;
  return { year: Number(p.year), month: Number(p.month), day: Number(p.day), hour, minute: Number(p.minute), weekday, isoDate: `${p.year}-${p.month}-${p.day}` };
}

export function formatHour(hour) {
  const suffix = hour < 12 ? 'a.m.' : 'p.m.';
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12}:00 ${suffix}`;
}

function describeDate(parts) {
  return `${DAY_NAMES[parts.weekday]} ${String(parts.day).padStart(2, '0')}/${String(parts.month).padStart(2, '0')}/${parts.year}`;
}

function isWorkingDay(parts) {
  return BUSINESS.schedule.days.includes(parts.weekday) && !HOLIDAYS.has(parts.isoDate);
}

/**
 * Estado de atención en un instante dado: si está abierto, por qué no, y cuándo es el siguiente horario hábil.
 * @returns {{ isOpen: boolean, reason: string|null, now: string, nextOpening: string|null, isHoliday: boolean }}
 */
export function getBusinessStatus(date = new Date()) {
  const { openHour, closeHour } = BUSINESS.schedule;
  const now = zonedParts(date);
  const isHoliday = HOLIDAYS.has(now.isoDate);
  const minutes = now.hour * 60 + now.minute;
  const isOpen = isWorkingDay(now) && minutes >= openHour * 60 && minutes < closeHour * 60;

  let reason = null;
  if (!isOpen) {
    if (isHoliday) reason = 'feriado';
    else if (now.weekday === 0) reason = 'domingo';
    else if (minutes < openHour * 60) reason = 'antes_de_apertura';
    else reason = 'despues_de_cierre';
  }

  let nextOpening = null;
  if (!isOpen) {
    // Busca el primer día hábil (hoy si aún no abre, si no desde mañana).
    const startsToday = isWorkingDay(now) && minutes < openHour * 60;
    for (let i = startsToday ? 0 : 1; i <= 14; i += 1) {
      const candidate = zonedParts(new Date(date.getTime() + i * 86_400_000));
      if (isWorkingDay(candidate)) {
        nextOpening = `${describeDate(candidate)} a las ${formatHour(openHour)}`;
        break;
      }
    }
  }

  return {
    isOpen,
    reason,
    isHoliday,
    now: `${describeDate(now)}, ${String(now.hour).padStart(2, '0')}:${String(now.minute).padStart(2, '0')} (hora de Lima)`,
    nextOpening,
  };
}
