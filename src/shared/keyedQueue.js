// Cola por clave (p. ej. PSID del cliente) con agrupación temporal (debounce) y procesamiento en serie.
//
//  - Mensajes seguidos del mismo cliente dentro de `debounceMs` se agrupan en un solo turno
//    ("quiero cemento" + "y 2 brochas" → un solo mensaje para el agente).
//  - Los eventos marcados como `flushImmediately` (botones/postbacks) no esperan ni se mezclan.
//  - Para cada clave hay como máximo un procesamiento activo: el siguiente lote espera a que termine el anterior,
//    así dos turnos nunca escriben a la vez sobre el mismo thread del checkpointer.
//
// En un despliegue con varias réplicas esto se reemplaza por una cola distribuida con agrupación por clave
// (p. ej. BullMQ/Redis con "group key" o SQS FIFO con MessageGroupId).

export class KeyedQueue {
  /**
   * @param {{ debounceMs?: number, merge: (events: any[]) => any, process: (key: string, item: any) => Promise<void>, onError?: (err: Error, key: string) => void }} opts
   */
  constructor({ debounceMs = 1200, merge, process, onError = () => {} }) {
    this.debounceMs = debounceMs;
    this.merge = merge;
    this.process = process;
    this.onError = onError;
    this.buffers = new Map(); // key → { events, timer }
    this.chains = new Map(); // key → Promise del último procesamiento
  }

  /** Encola un evento para la clave dada. */
  push(key, event, { flushImmediately = false } = {}) {
    const buf = this.buffers.get(key) ?? { events: [], timer: null };
    if (flushImmediately) {
      if (buf.events.length) this._flush(key); // primero lo acumulado, en orden
      this._schedule(key, event);
      return;
    }
    buf.events.push(event);
    clearTimeout(buf.timer);
    buf.timer = setTimeout(() => this._flush(key), this.debounceMs);
    this.buffers.set(key, buf);
  }

  _flush(key) {
    const buf = this.buffers.get(key);
    if (!buf || !buf.events.length) return;
    clearTimeout(buf.timer);
    this.buffers.delete(key);
    this._schedule(key, buf.events.length === 1 ? buf.events[0] : this.merge(buf.events));
  }

  _schedule(key, item) {
    const previous = this.chains.get(key) ?? Promise.resolve();
    const next = previous
      .then(() => this.process(key, item))
      .catch((err) => this.onError(err, key))
      .finally(() => {
        if (this.chains.get(key) === next) this.chains.delete(key);
      });
    this.chains.set(key, next);
    return next;
  }

  /** Espera a que se vacíen los buffers y terminen los procesamientos en curso (apagado ordenado). */
  async drain() {
    for (const key of [...this.buffers.keys()]) this._flush(key);
    await Promise.allSettled([...this.chains.values()]);
  }

  get size() {
    return this.buffers.size + this.chains.size;
  }
}
