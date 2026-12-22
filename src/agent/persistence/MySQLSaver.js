// Checkpointer de LangGraph sobre MySQL (memoria de corto plazo persistente).
//
// LangGraph no ofrece un checkpointer oficial para MySQL (sí para Postgres, SQLite, Redis y MongoDB). Esta clase
// implementa el contrato de BaseCheckpointSaver con la misma semántica que el MemorySaver de referencia y se valida
// con la suite oficial @langchain/langgraph-checkpoint-validation (tests/checkpoint).
//
//  - lg_checkpoints        → una fila por checkpoint (estructura y versiones de canales + metadatos JSON consultables)
//  - lg_checkpoint_blobs   → valor de cada canal por versión: solo se escriben los canales que cambiaron (deltas)
//  - lg_checkpoint_writes  → escrituras pendientes por tarea (permiten reanudar tras fallos e interrupciones)
//
// Las columnas de texto usan colación binaria: los ids uuid6 ordenan cronológicamente igual que en el MemorySaver.
import {
  BaseCheckpointSaver,
  TASKS,
  WRITES_IDX_MAP,
  copyCheckpoint,
  getCheckpointId,
  maxChannelVersion,
} from '@langchain/langgraph-checkpoint';

const decoder = new TextDecoder();

export class MySQLSaver extends BaseCheckpointSaver {
  /**
   * @param {import('mysql2/promise').Pool} pool
   * @param {import('@langchain/langgraph-checkpoint').SerializerProtocol} [serde]
   */
  constructor(pool, serde) {
    super(serde);
    this.pool = pool;
  }

  async _serialize(value) {
    const [type, data] = await this.serde.dumpsTyped(value);
    return [type, typeof data === 'string' ? Buffer.from(data) : Buffer.from(data)];
  }

  async _loadWrites(threadId, checkpointNs, checkpointId) {
    const [rows] = await this.pool.execute(
      `SELECT task_id, channel, value_type, value FROM lg_checkpoint_writes
       WHERE thread_id = ? AND checkpoint_ns = ? AND checkpoint_id = ?
       ORDER BY task_path, task_id, idx`,
      [threadId, checkpointNs, checkpointId],
    );
    return Promise.all(rows.map(async (r) => [r.task_id, r.channel, await this.serde.loadsTyped(r.value_type, r.value)]));
  }

  /** Compatibilidad con checkpoints antiguos (v < 4): los "sends" pendientes vivían como escrituras del padre. */
  async _migratePendingSends(checkpoint, threadId, checkpointNs, parentCheckpointId) {
    const [rows] = await this.pool.execute(
      `SELECT value_type, value FROM lg_checkpoint_writes
       WHERE thread_id = ? AND checkpoint_ns = ? AND checkpoint_id = ? AND channel = ?
       ORDER BY task_path, task_id, idx`,
      [threadId, checkpointNs, parentCheckpointId, TASKS],
    );
    const pendingSends = await Promise.all(rows.map((r) => this.serde.loadsTyped(r.value_type, r.value)));
    checkpoint.channel_values ??= {};
    checkpoint.channel_values[TASKS] = pendingSends;
    checkpoint.channel_versions ??= {};
    checkpoint.channel_versions[TASKS] =
      Object.keys(checkpoint.channel_versions).length > 0
        ? maxChannelVersion(...Object.values(checkpoint.channel_versions))
        : this.getNextVersion(undefined);
  }

  /** Reconstruye channel_values a partir de los blobs de cada canal en la versión registrada por el checkpoint. */
  async _loadChannelValues(threadId, checkpointNs, channelVersions = {}) {
    const entries = Object.entries(channelVersions);
    if (!entries.length) return {};
    const [rows] = await this.pool.query(
      `SELECT channel, value_type, value FROM lg_checkpoint_blobs
       WHERE thread_id = ? AND checkpoint_ns = ? AND (channel, version) IN (?)`,
      [threadId, checkpointNs, entries.map(([ch, v]) => [ch, String(v)])],
    );
    const values = {};
    for (const r of rows) {
      if (r.value_type !== 'empty') values[r.channel] = await this.serde.loadsTyped(r.value_type, r.value);
    }
    return values;
  }

  async _rowToTuple(row, config) {
    const checkpoint = await this.serde.loadsTyped(row.checkpoint_type, row.checkpoint);
    checkpoint.channel_values = {
      ...(checkpoint.channel_values ?? {}),
      ...(await this._loadChannelValues(row.thread_id, row.checkpoint_ns, checkpoint.channel_versions)),
    };
    if (checkpoint.v < 4 && row.parent_checkpoint_id) {
      await this._migratePendingSends(checkpoint, row.thread_id, row.checkpoint_ns, row.parent_checkpoint_id);
    }
    const tuple = {
      config: config ?? {
        configurable: { thread_id: row.thread_id, checkpoint_ns: row.checkpoint_ns, checkpoint_id: row.checkpoint_id },
      },
      checkpoint,
      metadata: await this.serde.loadsTyped('json', row.metadata_text),
      pendingWrites: await this._loadWrites(row.thread_id, row.checkpoint_ns, row.checkpoint_id),
    };
    if (row.parent_checkpoint_id) {
      tuple.parentConfig = {
        configurable: { thread_id: row.thread_id, checkpoint_ns: row.checkpoint_ns, checkpoint_id: row.parent_checkpoint_id },
      };
    }
    return tuple;
  }

  static SELECT = `SELECT thread_id, checkpoint_ns, checkpoint_id, parent_checkpoint_id, checkpoint_type, checkpoint,
                          CAST(metadata AS CHAR) AS metadata_text
                   FROM lg_checkpoints`;

  async getTuple(config) {
    const threadId = config.configurable?.thread_id;
    if (threadId === undefined) return undefined;
    const checkpointNs = config.configurable?.checkpoint_ns ?? '';
    const checkpointId = getCheckpointId(config);
    const [rows] = checkpointId
      ? await this.pool.execute(`${MySQLSaver.SELECT} WHERE thread_id = ? AND checkpoint_ns = ? AND checkpoint_id = ?`, [
          threadId,
          checkpointNs,
          checkpointId,
        ])
      : await this.pool.execute(`${MySQLSaver.SELECT} WHERE thread_id = ? AND checkpoint_ns = ? ORDER BY checkpoint_id DESC LIMIT 1`, [
          threadId,
          checkpointNs,
        ]);
    if (!rows.length) return undefined;
    // Con checkpoint_id explícito se devuelve el config recibido (mismo contrato que MemorySaver).
    return this._rowToTuple(rows[0], checkpointId ? config : undefined);
  }

  async *list(config, options = {}) {
    const { before, limit, filter } = options;
    const where = [];
    const params = [];
    if (config?.configurable?.thread_id !== undefined) {
      where.push('thread_id = ?');
      params.push(config.configurable.thread_id);
    }
    if (config?.configurable?.checkpoint_ns !== undefined) {
      where.push('checkpoint_ns = ?');
      params.push(config.configurable.checkpoint_ns);
    }
    if (config?.configurable?.checkpoint_id) {
      where.push('checkpoint_id = ?');
      params.push(config.configurable.checkpoint_id);
    }
    if (before?.configurable?.checkpoint_id) {
      where.push('checkpoint_id < ?');
      params.push(before.configurable.checkpoint_id);
    }
    for (const [key, value] of Object.entries(filter ?? {})) {
      if (value === undefined) continue;
      where.push('JSON_EXTRACT(metadata, ?) = CAST(? AS JSON)');
      params.push(`$."${key.replace(/"/g, '\\"')}"`, JSON.stringify(value));
    }
    let sql = `${MySQLSaver.SELECT}${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY checkpoint_id DESC`;
    if (limit !== undefined) {
      if (limit <= 0) return;
      sql += ` LIMIT ${Number.parseInt(limit, 10)}`;
    }
    const [rows] = await this.pool.query(sql, params);
    for (const row of rows) yield await this._rowToTuple(row);
  }

  async put(config, checkpoint, metadata, newVersions = {}) {
    const threadId = config.configurable?.thread_id;
    if (threadId === undefined) {
      throw new Error('Failed to put checkpoint. The passed RunnableConfig is missing a required "thread_id" field in its "configurable" property.');
    }
    const checkpointNs = config.configurable?.checkpoint_ns ?? '';
    const parentId = config.configurable?.checkpoint_id ?? null;
    const prepared = copyCheckpoint(checkpoint);
    const channelValues = prepared.channel_values ?? {};
    prepared.channel_values = {}; // los valores viven en lg_checkpoint_blobs (por versión)
    const [[type, data], [, meta]] = await Promise.all([this._serialize(prepared), this._serialize(metadata)]);
    const blobs = await Promise.all(
      Object.entries(newVersions).map(async ([channel, version]) => {
        if (!(channel in channelValues) || channelValues[channel] === undefined) {
          return [threadId, checkpointNs, channel, String(version), 'empty', null];
        }
        const [vType, vData] = await this._serialize(channelValues[channel]);
        return [threadId, checkpointNs, channel, String(version), vType, vData];
      }),
    );
    if (blobs.length) {
      await this.pool.query(
        `INSERT INTO lg_checkpoint_blobs (thread_id, checkpoint_ns, channel, version, value_type, value) VALUES ?
         ON DUPLICATE KEY UPDATE value_type = VALUES(value_type), value = VALUES(value)`,
        [blobs],
      );
    }
    await this.pool.execute(
      `INSERT INTO lg_checkpoints (thread_id, checkpoint_ns, checkpoint_id, parent_checkpoint_id, checkpoint_type, checkpoint, metadata)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE parent_checkpoint_id = VALUES(parent_checkpoint_id), checkpoint_type = VALUES(checkpoint_type),
                               checkpoint = VALUES(checkpoint), metadata = VALUES(metadata)`,
      [threadId, checkpointNs, checkpoint.id, parentId, type, data, decoder.decode(meta)],
    );
    return { configurable: { thread_id: threadId, checkpoint_ns: checkpointNs, checkpoint_id: checkpoint.id } };
  }

  async putWrites(config, writes, taskId, taskPath = '') {
    const threadId = config.configurable?.thread_id;
    const checkpointNs = config.configurable?.checkpoint_ns ?? '';
    const checkpointId = config.configurable?.checkpoint_id;
    if (threadId === undefined) {
      throw new Error('Failed to put writes. The passed RunnableConfig is missing a required "thread_id" field in its "configurable" property.');
    }
    if (checkpointId === undefined) {
      throw new Error('Failed to put writes. The passed RunnableConfig is missing a required "checkpoint_id" field in its "configurable" property.');
    }
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      for (const [idx, [channel, value]] of writes.entries()) {
        const writeIdx = WRITES_IDX_MAP[channel] || idx;
        const [type, data] = await this._serialize(value);
        const params = [threadId, checkpointNs, checkpointId, taskId, writeIdx, channel, type, data, taskPath ?? ''];
        // Escrituras normales (idx ≥ 0): no se sobrescriben (reintentos idempotentes).
        // Especiales (error, interrupt, resume…; idx < 0): la última gana.
        const sql =
          writeIdx >= 0
            ? `INSERT IGNORE INTO lg_checkpoint_writes (thread_id, checkpoint_ns, checkpoint_id, task_id, idx, channel, value_type, value, task_path)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
            : `INSERT INTO lg_checkpoint_writes (thread_id, checkpoint_ns, checkpoint_id, task_id, idx, channel, value_type, value, task_path)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON DUPLICATE KEY UPDATE channel = VALUES(channel), value_type = VALUES(value_type), value = VALUES(value), task_path = VALUES(task_path)`;
        await conn.execute(sql, params);
      }
      await conn.commit();
    } catch (err) {
      await conn.rollback().catch(() => {});
      throw err;
    } finally {
      conn.release();
    }
  }

  async deleteThread(threadId) {
    await this.pool.execute('DELETE FROM lg_checkpoint_writes WHERE thread_id = ?', [threadId]);
    await this.pool.execute('DELETE FROM lg_checkpoint_blobs WHERE thread_id = ?', [threadId]);
    await this.pool.execute('DELETE FROM lg_checkpoints WHERE thread_id = ?', [threadId]);
  }
}
