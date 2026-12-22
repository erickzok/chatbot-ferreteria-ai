// Jerarquía de errores de la aplicación. El middleware central traduce cada tipo a su código HTTP,
// y el resto del código lanza errores con significado de negocio en vez de devolver códigos sueltos.

export class AppError extends Error {
  /**
   * @param {string} message mensaje seguro para mostrar al cliente de la API
   * @param {{ status?: number, code?: string, details?: unknown, cause?: unknown, expose?: boolean }} [opts]
   */
  constructor(message, { status = 500, code = 'INTERNAL_ERROR', details, cause, expose = status < 500 } = {}) {
    super(message, { cause });
    this.name = this.constructor.name;
    this.status = status;
    this.code = code;
    this.details = details;
    this.expose = expose;
  }
}

export class ValidationError extends AppError {
  constructor(message = 'Solicitud inválida', details) {
    super(message, { status: 400, code: 'VALIDATION_ERROR', details });
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'No autorizado') {
    super(message, { status: 401, code: 'UNAUTHORIZED' });
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'Acceso denegado') {
    super(message, { status: 403, code: 'FORBIDDEN' });
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Recurso no encontrado') {
    super(message, { status: 404, code: 'NOT_FOUND' });
  }
}

export class ConflictError extends AppError {
  constructor(message = 'Conflicto con el estado actual', details) {
    super(message, { status: 409, code: 'CONFLICT', details });
  }
}

/** Error de negocio esperado (p. ej. stock insuficiente). El agente lo recibe como resultado, no como excepción. */
export class BusinessRuleError extends AppError {
  constructor(message, details) {
    super(message, { status: 422, code: 'BUSINESS_RULE', details });
  }
}

/** Falla de un servicio externo (OpenAI, Meta, Milvus). */
export class ExternalServiceError extends AppError {
  constructor(service, message, cause) {
    super(`Error en servicio externo (${service})`, { status: 502, code: 'EXTERNAL_SERVICE_ERROR', cause, expose: true });
    this.service = service;
    this.internalMessage = message;
  }
}
