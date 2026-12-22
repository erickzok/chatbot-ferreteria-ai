import { describe, expect, it } from 'vitest';
import { normalizePeruvianMobile, splitMessage, stripMarkdown, toSpeechText, formatPEN } from '../../src/shared/text.js';
import { getBusinessStatus } from '../../src/shared/time.js';
import { KeyedQueue } from '../../src/shared/keyedQueue.js';

// Fechas en UTC; Lima = UTC-5 (sin horario de verano).
const lima = (iso) => new Date(`${iso}-05:00`);

describe('getBusinessStatus — horario lunes a sábado 8:00–18:00 (Lima) y feriados', () => {
  it('abierto un martes a las 10:00', () => {
    expect(getBusinessStatus(lima('2026-12-22T10:00:00')).isOpen).toBe(true);
  });

  it('cerrado después de las 18:00 y el siguiente horario hábil es el día siguiente', () => {
    const s = getBusinessStatus(lima('2026-12-21T23:10:00'));
    expect(s.isOpen).toBe(false);
    expect(s.reason).toBe('despues_de_cierre');
    expect(s.nextOpening).toBe('martes 22/12/2026 a las 8:00 a.m.');
  });

  it('cerrado en domingo y abre el lunes', () => {
    const s = getBusinessStatus(lima('2026-12-27T11:00:00'));
    expect(s.reason).toBe('domingo');
    expect(s.nextOpening).toMatch(/^lunes 28\/12\/2026/);
  });

  it('cerrado en feriado (Navidad) aunque sea día laborable', () => {
    const s = getBusinessStatus(lima('2026-12-25T10:00:00'));
    expect(s.isOpen).toBe(false);
    expect(s.reason).toBe('feriado');
    expect(s.nextOpening).toMatch(/^sábado 26\/12\/2026/);
  });

  it('antes de la apertura, abre el mismo día', () => {
    expect(getBusinessStatus(lima('2026-12-22T06:30:00')).nextOpening).toBe('martes 22/12/2026 a las 8:00 a.m.');
  });
});

describe('utilidades de texto', () => {
  it('valida y normaliza celulares peruanos', () => {
    expect(normalizePeruvianMobile('987 654 321')).toBe('987654321');
    expect(normalizePeruvianMobile('+51 987-654-321')).toBe('987654321');
    expect(normalizePeruvianMobile('012345678')).toBeNull();
    expect(normalizePeruvianMobile('98765432')).toBeNull();
  });

  it('divide mensajes largos respetando el límite de Messenger', () => {
    const text = Array.from({ length: 60 }, (_, i) => `Línea ${i} con contenido de relleno suficiente.`).join('\n');
    const parts = splitMessage(text, 500);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((p) => p.length <= 500)).toBe(true);
    expect(parts.join('\n')).toBe(text);
  });

  it('formatea montos y los adapta para voz', () => {
    expect(formatPEN(28.5)).toBe('S/ 28.50');
    expect(toSpeechText('Total: S/ 28.50')).toBe('Total: 28 soles con 50 céntimos');
    expect(toSpeechText('Son S/ 32.00')).toBe('Son 32 soles');
  });

  it('convierte markdown a texto plano', () => {
    expect(stripMarkdown('## Título\n**negrita** y `código`')).toBe('Título\nnegrita y código');
  });
});

describe('KeyedQueue — orden por cliente y agrupación de mensajes seguidos', () => {
  it('agrupa mensajes dentro de la ventana y procesa en serie', async () => {
    const processed = [];
    const q = new KeyedQueue({
      debounceMs: 30,
      merge: (evs) => evs.map((e) => e.text).join(' + '),
      process: async (key, item) => {
        await new Promise((r) => setTimeout(r, 20));
        processed.push(`${key}:${typeof item === 'string' ? item : item.text}`);
      },
    });
    q.push('A', { text: 'quiero cemento' });
    q.push('A', { text: 'y 2 brochas' });
    q.push('B', { text: 'hola' });
    q.push('A', { text: 'CONFIRMAR' }, { flushImmediately: true });
    await q.drain();
    expect(processed).toContain('A:quiero cemento + y 2 brochas');
    expect(processed).toContain('B:hola');
    expect(processed.indexOf('A:quiero cemento + y 2 brochas')).toBeLessThan(processed.indexOf('A:CONFIRMAR'));
  });
});
