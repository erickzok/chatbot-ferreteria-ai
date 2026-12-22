// Middlewares transversales de la API.
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { logger } from '../config/logger.js';
import { AppError, NotFoundError, UnauthorizedError, ValidationError } from '../shared/errors.js';

/** Asigna un identificador a cada petición (se devuelve en X-Request-Id y aparece en los logs y errores). */
export function requestId(req, res, next) {
  req.id = req.get('x-request-id')?.slice(0, 64) || randomUUID();
  res.set('X-Request-Id', req.id);
  next();
}

const safeEqual = (a, b) => {
  const x = Buffer.from(String(a ?? ''));
  const y = Buffer.from(String(b ?? ''));
  return x.length === y.length && timingSafeEqual(x, y);
};

/** Protege rutas con una API key enviada en el encabezado X-API-Key (comparación en tiempo constante). */
export const requireApiKey = (expected) => (req, _res, next) => {
  if (!expected) return next(); // clave no configurada → ruta abierta (solo recomendado en desarrollo)
  if (!safeEqual(req.get('x-api-key'), expected)) return next(new UnauthorizedError('API key inválida o ausente'));
  return next();
};

/**
 * Valida body/query/params con esquemas zod y reemplaza los valores por los ya validados.
 * @param {{ body?: import('zod').ZodType, query?: import('zod').ZodType, params?: import('zod').ZodType }} schemas
 */
export const validate = (schemas) => (req, _res, next) => {
  for (const part of ['params', 'query', 'body']) {
    if (!schemas[part]) continue;
    const result = schemas[part].safeParse(req[part] ?? {});
    if (!result.success) {
      return next(new ValidationError('Datos de entrada inválidos', result.error.issues.map((i) => ({ campo: i.path.join('.'), mensaje: i.message }))));
    }
    if (part === 'query') req.validatedQuery = result.data;
    else req[part] = result.data;
  }
  return next();
};

export function notFound(req, _res, next) {
  next(new NotFoundError(`Ruta no encontrada: ${req.method} ${req.path}`));
}

/** Manejador central: formato de error uniforme, sin filtrar detalles internos en errores 5xx. */
// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, _next) {
  let error = err;
  if (err?.type === 'entity.parse.failed') error = new ValidationError('El cuerpo de la solicitud no es un JSON válido');
  else if (err?.type === 'entity.too.large' || err?.code === 'LIMIT_FILE_SIZE') error = new AppError('El contenido supera el tamaño permitido', { status: 413, code: 'PAYLOAD_TOO_LARGE' });
  else if (!(err instanceof AppError)) error = new AppError('Error interno del servidor', { status: 500, cause: err });

  const level = error.status >= 500 ? 'error' : 'warn';
  logger[level]({ reqId: req.id, code: error.code, status: error.status, err: err.message, stack: error.status >= 500 ? err.stack : undefined }, 'Error en la solicitud');

  res.status(error.status).json({
    error: {
      code: error.code,
      message: error.expose ? error.message : 'Ocurrió un error inesperado. Intenta nuevamente.',
      ...(error.details && error.expose ? { details: error.details } : {}),
      requestId: req.id,
    },
  });
}
