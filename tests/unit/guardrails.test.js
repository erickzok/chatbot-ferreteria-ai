import { describe, expect, it } from 'vitest';
import { AIMessage, HumanMessage, ToolMessage } from '@langchain/core/messages';
import { applyGuardrails, lastAssistantText, toolsUsedThisTurn, unverifiedAmounts } from '../../src/agent/guardrails.js';
import { PHRASES } from '../../src/config/business.js';

describe('applyGuardrails — reglas obligatorias del examen', () => {
  it('antepone el saludo exacto en el primer contacto', () => {
    const out = applyGuardrails('Sí, tenemos cemento Portland.', { isFirstContact: true });
    expect(out.startsWith(PHRASES.greeting)).toBe(true);
    expect(out).toContain('Sí, tenemos cemento Portland.');
  });

  it('no duplica el saludo si el modelo ya saludó con otra puntuación', () => {
    const out = applyGuardrails('hola, ¿En qué puedo ayudarte hoy?', { isFirstContact: true });
    expect(out).toBe(PHRASES.greeting);
  });

  it('reemplaza un saludo genérico corto por el saludo exigido', () => {
    const out = applyGuardrails('¡Hola!\nClaro, te ayudo con eso.', { isFirstContact: true });
    expect(out).toBe(`${PHRASES.greeting}\n\nClaro, te ayudo con eso.`);
  });

  it('no agrega saludo fuera del primer contacto', () => {
    expect(applyGuardrails('Claro.', { isFirstContact: false })).toBe('Claro.');
  });

  it('garantiza la frase exacta de "sin información" cuando se registró una consulta pendiente', () => {
    const out = applyGuardrails('No tengo ese dato.', { askedPendingQuestion: true });
    expect(out.startsWith(PHRASES.noInformation)).toBe(true);
  });

  it('no repite la frase de "sin información" si ya está presente', () => {
    const text = `${PHRASES.noInformation}\nSí contamos con delivery.`;
    expect(applyGuardrails(text, { askedPendingQuestion: true })).toBe(text);
  });

  it('elimina markdown que Messenger no muestra', () => {
    expect(applyGuardrails('**Total:** S/ 10.00\n- Cemento')).toBe('Total: S/ 10.00\n• Cemento');
  });
});

describe('inspección del turno', () => {
  const messages = [
    new HumanMessage('hola'),
    new AIMessage({ content: '', tool_calls: [{ id: '1', name: 'viejo', args: {} }] }),
    new HumanMessage('¿delivery?'),
    new AIMessage({ content: '', tool_calls: [{ id: '2', name: 'buscar_informacion_tienda', args: {} }] }),
    new ToolMessage({ content: '{}', tool_call_id: '2' }),
    new AIMessage({ content: [{ type: 'text', text: 'Sí hay delivery.' }] }),
  ];

  it('lista solo las herramientas usadas desde el último mensaje del cliente', () => {
    expect(toolsUsedThisTurn(messages)).toEqual(['buscar_informacion_tienda']);
  });

  it('obtiene el texto de la respuesta aunque venga en bloques (API de Responses)', () => {
    expect(lastAssistantText(messages)).toBe('Sí hay delivery.');
  });
});

describe('unverifiedAmounts — auditoría anti-alucinación', () => {
  it('detecta montos que no salen de datos verificados', () => {
    expect(unverifiedAmounts('Total: S/ 57.00 y envío S/ 10', [28.5, 57])).toEqual(['10.00']);
  });
});
