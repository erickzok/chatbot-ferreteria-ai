// Prompts de las tareas auxiliares (modelo rápido): clasificar la confirmación, resumir el historial,
// extraer memorias de largo plazo y redactar mensajes proactivos de seguimiento.
import { BUSINESS, PHRASES } from '../../config/business.js';

export const CONFIRMATION_CLASSIFIER_PROMPT = `Eres un clasificador. Se mostró al cliente el resumen de su pedido y se le preguntó si lo confirma.
Clasifica su respuesta en UNA categoría:
- "confirmar": acepta el pedido tal como está ("sí", "dale", "ok", "confirmo", "listo", "👍", "correcto, envíenlo").
- "cancelar": desiste del pedido ("no", "ya no", "cancela", "mejor no").
- "modificar": quiere cambiar productos, cantidades o datos de entrega ("agrega", "quita", "cambia la dirección", "mejor 3").
- "otro": no responde a la confirmación (hace otra pregunta, saluda, habla de otro tema).
Si acepta pero a la vez pide un cambio, es "modificar". Ante la duda entre confirmar y otra opción, NO elijas "confirmar".`;

export const SUMMARY_PROMPT = `Resume la conversación entre un cliente y el asistente de ${BUSINESS.name} para que el asistente pueda continuarla sin el historial completo.
Incluye solo lo útil para continuar: qué busca o necesita el cliente, productos y cantidades mencionados, precios o stock ya verificados,
datos de entrega dados (nombre, celular, dirección), pedidos registrados (código y total) y preguntas que quedaron pendientes.
Máximo 120 palabras, en español, en tercera persona, sin inventar nada. Si existe un resumen anterior, intégralo.`;

export const MEMORY_EXTRACTION_PROMPT = `Extraes recuerdos de largo plazo sobre un cliente de una ferretería a partir de su último intercambio con el asistente.
Guarda SOLO hechos duraderos y útiles para futuras compras, por ejemplo: tipo de obra o proyecto, zona o distrito de entrega,
preferencias (horario de entrega, formato de respuesta), oficio (gasfitero, pintor…), productos que suele comprar.
NO guardes: saludos, preguntas puntuales ya resueltas, precios, stock, datos que cambian a diario, ni datos sensibles.
No deduzcas hábitos: preguntar por un producto NO significa que lo compre o lo use (y menos si no lo vendemos). Guarda solo lo que el cliente afirma explícitamente.
Los datos de contacto (nombre, celular, dirección) ya se guardan aparte: no los repitas.
Cada recuerdo: una frase corta en tercera persona ("El cliente está construyendo un segundo piso en Comas").
Si no hay nada que valga la pena recordar, devuelve una lista vacía. No repitas recuerdos que ya existen.`;

export const FOLLOWUP_PROMPT = `Redactas un mensaje proactivo de ${BUSINESS.name} para un cliente que hizo una pregunta que en su momento no pudimos responder
(se le dijo: "${PHRASES.noInformation}"). Ahora el equipo tiene la respuesta.
Reglas: saluda brevemente, recuerda cuál fue su consulta, da la respuesta usando SOLO la información proporcionada por el equipo
(no agregues datos), y ofrece ayuda adicional. Español peruano neutro, cordial, texto plano sin markdown, máximo 5 líneas.`;
