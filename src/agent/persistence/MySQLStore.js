// Store de LangGraph (memoria de LARGO plazo) sobre MySQL, con índice semántico opcional en Milvus.
//
// "MySQL guarda el dato, Milvus guarda el índice": cada item vive en lg_store (fuente de verdad) y, si es indexable,
// su texto se vectoriza en la colección memory_index. store.search(namespace, { query }) busca por similitud en Milvus
// filtrando por namespace y devuelve los items completos desde MySQL con su puntaje.
//
// Uso en el bot: namespace ["customers", <id>, "memories"] guarda hechos útiles del cliente entre conversaciones
// (p. ej. "la obra queda en Comas", "prefiere entregas por la tarde").
import { createHash } from 'node:crypto';
import { BaseStore, validateNamespace } from '@langchain/langgraph-checkpoint';

const SEP = '.';
const toPath = (ns) => ns.join(SEP);
const fromPath = (p) => (p === '' ? [] : p.split(SEP));
const vectorId = (nsPath, key) => createHash('sha1').update(`${nsPath}\u0000${key}`).digest('hex');

function matchesFilter(value, filter = {}) {
  return Object.entries(filter).every(([field, cond]) => {
    const actual = value?.[field];
    if (cond !== null && typeof cond === 'object' && !Array.isArray(cond)) {
      return Object.entries(cond).every(([op, expected]) => {
        switch (op) {
          case '$eq': return actual === expected;
          case '$ne': return actual !== expected;
          case '$gt': return actual > expected;
          case '$gte': return actual >= expected;
          case '$lt': return actual < expected;
          case '$lte': return actual <= expected;
          default: return JSON.stringify(actual?.[op]) === JSON.stringify(expected);
        }
      });
    }
    return JSON.stringify(actual) === JSON.stringify(cond);
  });
}

function matchesCondition(ns, { matchType, path }) {
  if (path.length > ns.length) return false;
  const slice = matchType === 'prefix' ? ns.slice(0, path.length) : ns.slice(ns.length - path.length);
  return path.every((label, i) => label === '*' || label === slice[i]);
}

export class MySQLStore extends BaseStore {
  /**
   * @param {import('mysql2/promise').Pool} pool
   * @param {{ index?: { milvus: import('@zilliz/milvus2-sdk-node').MilvusClient, collection: string,
   *                     embed: (texts: string[]) => Promise<number[][]>, fields?: string[] } }} [options]
   */
  constructor(pool, options = {}) {
    super();
    this.pool = pool;
    this.index = options.index;
  }

  async batch(operations) {
    const results = [];
    for (const op of operations) {
      if ('key' in op && 'value' in op) results.push(await this._put(op));
      else if ('key' in op) results.push(await this._get(op));
      else if ('namespacePrefix' in op) results.push(await this._search(op));
      else if ('matchConditions' in op || 'maxDepth' in op) results.push(await this._listNamespaces(op));
      else throw new Error(`Operación de store no soportada: ${JSON.stringify(op)}`);
    }
    return results;
  }

  _toItem(row, score) {
    const item = {
      namespace: fromPath(row.namespace_path),
      key: row.item_key,
      value: typeof row.value === 'string' ? JSON.parse(row.value) : row.value,
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
    };
    if (score !== undefined) item.score = score;
    return item;
  }

  async _get({ namespace, key }) {
    const [rows] = await this.pool.execute('SELECT * FROM lg_store WHERE namespace_path = ? AND item_key = ?', [toPath(namespace), key]);
    return rows[0] ? this._toItem(rows[0]) : null;
  }

  _textFor(value, fields) {
    const selected = (fields?.length ? fields : this.index?.fields ?? ['text']).map((f) => value?.[f]).filter((v) => v !== undefined && v !== null);
    return (selected.length ? selected.map((v) => (typeof v === 'string' ? v : JSON.stringify(v))).join(' \n') : JSON.stringify(value)).slice(0, 4000);
  }

  async _put({ namespace, key, value, index }) {
    const nsPath = toPath(namespace);
    if (value === null) {
      await this.pool.execute('DELETE FROM lg_store WHERE namespace_path = ? AND item_key = ?', [nsPath, key]);
      if (this.index) await this.index.milvus.delete({ collection_name: this.index.collection, ids: [vectorId(nsPath, key)] }).catch(() => {});
      return undefined;
    }
    validateNamespace(namespace);
    await this.pool.execute(
      `INSERT INTO lg_store (namespace_path, item_key, value) VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE value = VALUES(value), updated_at = CURRENT_TIMESTAMP(3)`,
      [nsPath, key, JSON.stringify(value)],
    );
    if (this.index && index !== false) {
      const text = this._textFor(value, Array.isArray(index) ? index : undefined);
      const [dense] = await this.index.embed([text]);
      await this.index.milvus.upsert({
        collection_name: this.index.collection,
        data: [{ id: vectorId(nsPath, key), namespace: nsPath, item_key: key, text, dense }],
      });
    }
    return undefined;
  }

  async _search({ namespacePrefix, filter, limit = 10, offset = 0, query }) {
    const prefix = toPath(namespacePrefix);
    if (query && this.index) {
      const [vector] = await this.index.embed([query]);
      const safe = prefix.replace(/["\\%_]/g, (c) => `\\${c}`);
      const res = await this.index.milvus.search({
        collection_name: this.index.collection,
        data: [vector],
        anns_field: 'dense',
        limit: (limit + offset) * 3,
        output_fields: ['namespace', 'item_key'],
        filter: prefix ? `namespace == "${safe}" or namespace like "${safe}.%"` : '',
      });
      const hits = res.results || [];
      if (!hits.length) return [];
      const items = [];
      for (const h of hits) {
        const [rows] = await this.pool.execute('SELECT * FROM lg_store WHERE namespace_path = ? AND item_key = ?', [h.namespace, h.item_key]);
        if (rows[0]) {
          const item = this._toItem(rows[0], Number(h.score));
          if (matchesFilter(item.value, filter)) items.push(item);
        }
      }
      return items.slice(offset, offset + limit);
    }
    const [rows] = prefix
      ? await this.pool.execute('SELECT * FROM lg_store WHERE namespace_path = ? OR namespace_path LIKE ? ORDER BY updated_at DESC', [
          prefix,
          `${prefix.replace(/[%_\\]/g, (c) => `\\${c}`)}${SEP}%`,
        ])
      : await this.pool.query('SELECT * FROM lg_store ORDER BY updated_at DESC');
    return rows
      .map((r) => this._toItem(r))
      .filter((item) => matchesFilter(item.value, filter))
      .slice(offset, offset + limit);
  }

  async _listNamespaces({ matchConditions = [], maxDepth, limit = 100, offset = 0 }) {
    const [rows] = await this.pool.query('SELECT DISTINCT namespace_path FROM lg_store');
    const unique = new Map();
    for (const { namespace_path: p } of rows) {
      let ns = fromPath(p);
      if (!matchConditions.every((c) => matchesCondition(ns, c))) continue;
      if (maxDepth !== undefined) ns = ns.slice(0, maxDepth);
      unique.set(toPath(ns), ns);
    }
    return [...unique.values()].sort((a, b) => toPath(a).localeCompare(toPath(b))).slice(offset, offset + limit);
  }
}
