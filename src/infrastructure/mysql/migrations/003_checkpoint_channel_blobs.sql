-- =====================================================================
-- 003 · Valores de canal versionados para el checkpointer (deltas)
-- Cada canal del grafo (messages, customer, draftOrder…) se guarda una vez por versión.
-- Un checkpoint solo escribe los canales que cambiaron (newVersions), igual que el checkpointer
-- oficial de Postgres: el historial de mensajes no se duplica en checkpoints donde no cambió.
-- =====================================================================

CREATE TABLE IF NOT EXISTS lg_checkpoint_blobs (
  thread_id     VARCHAR(160) NOT NULL,
  checkpoint_ns VARCHAR(255) NOT NULL DEFAULT '',
  channel       VARCHAR(255) NOT NULL,
  version       VARCHAR(64)  NOT NULL,
  value_type    VARCHAR(32)  NOT NULL COMMENT '"empty" si el canal quedó sin valor en esa versión',
  value         LONGBLOB     NULL,
  PRIMARY KEY (thread_id, checkpoint_ns, channel, version)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
