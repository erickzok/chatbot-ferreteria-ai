-- =====================================================================
-- 002 · Persistencia de LangGraph en MySQL
--   lg_checkpoints / lg_checkpoint_writes → memoria de corto plazo (MySQLSaver)
--   lg_store                              → memoria de largo plazo (MySQLStore)
-- =====================================================================

CREATE TABLE IF NOT EXISTS lg_checkpoints (
  thread_id            VARCHAR(160) NOT NULL,
  checkpoint_ns        VARCHAR(255) NOT NULL DEFAULT '',
  checkpoint_id        VARCHAR(64)  NOT NULL COMMENT 'uuid6: ordenable por tiempo',
  parent_checkpoint_id VARCHAR(64)  NULL,
  checkpoint_type      VARCHAR(32)  NOT NULL,
  checkpoint           LONGBLOB     NOT NULL COMMENT 'Estado serializado del grafo',
  metadata             JSON         NOT NULL,
  created_at           DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (thread_id, checkpoint_ns, checkpoint_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS lg_checkpoint_writes (
  thread_id     VARCHAR(160) NOT NULL,
  checkpoint_ns VARCHAR(255) NOT NULL DEFAULT '',
  checkpoint_id VARCHAR(64)  NOT NULL,
  task_id       VARCHAR(64)  NOT NULL,
  idx           INT          NOT NULL,
  channel       VARCHAR(255) NOT NULL,
  value_type    VARCHAR(32)  NOT NULL,
  value         LONGBLOB     NULL,
  task_path     VARCHAR(255) NOT NULL DEFAULT '',
  PRIMARY KEY (thread_id, checkpoint_ns, checkpoint_id, task_id, idx)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS lg_store (
  namespace_path VARCHAR(255) NOT NULL COMMENT 'Segmentos del namespace unidos por "." (p. ej. customers.12.memories)',
  item_key       VARCHAR(191) NOT NULL,
  value          JSON         NOT NULL,
  created_at     DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at     DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (namespace_path, item_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
