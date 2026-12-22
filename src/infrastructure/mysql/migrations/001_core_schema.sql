-- =====================================================================
-- 001 · Esquema de negocio: clientes, conversaciones, historial, catálogo,
--       pedidos, base de conocimiento (FAQ), consultas pendientes, idempotencia.
-- Todas las fechas se guardan en UTC con precisión de milisegundos.
-- =====================================================================

CREATE TABLE IF NOT EXISTS customers (
  id                     BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  channel                VARCHAR(20)  NOT NULL COMMENT 'messenger | api | web | eval',
  external_id            VARCHAR(120) NOT NULL COMMENT 'PSID de Messenger o id del usuario en el canal',
  display_name           VARCHAR(120) NULL     COMMENT 'Nombre del perfil del canal (si está disponible)',
  full_name              VARCHAR(150) NULL     COMMENT 'Nombre completo usado en pedidos',
  phone                  VARCHAR(20)  NULL,
  address                VARCHAR(255) NULL,
  preferred_reply_format ENUM('text','audio') NOT NULL DEFAULT 'text',
  first_seen_at          DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  last_seen_at           DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  last_inbound_at        DATETIME(3)  NULL     COMMENT 'Último mensaje del cliente (ventana de 24 h de Messenger)',
  UNIQUE KEY uq_customers_channel_external (channel, external_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS conversations (
  id              BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  customer_id     BIGINT UNSIGNED NOT NULL,
  thread_id       VARCHAR(160) NOT NULL COMMENT 'thread_id del checkpointer de LangGraph',
  status          ENUM('active','closed') NOT NULL DEFAULT 'active',
  summary         TEXT NULL COMMENT 'Resumen acumulado de la conversación (memoria compacta)',
  started_at      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  last_message_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  closed_at       DATETIME(3) NULL,
  UNIQUE KEY uq_conversations_thread (thread_id),
  KEY idx_conversations_customer (customer_id, status, last_message_at),
  CONSTRAINT fk_conversations_customer FOREIGN KEY (customer_id) REFERENCES customers (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS messages (
  id              BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  conversation_id BIGINT UNSIGNED NOT NULL,
  direction       ENUM('inbound','outbound') NOT NULL,
  role            ENUM('user','assistant','tool','system') NOT NULL,
  content_type    ENUM('text','image','audio','postback','quick_reply','mixed') NOT NULL DEFAULT 'text',
  content         TEXT NULL COMMENT 'Texto, transcripción del audio o descripción de la imagen',
  media_url       VARCHAR(500) NULL,
  payload         JSON NULL COMMENT 'Componentes enviados, herramientas usadas, metadatos',
  external_id     VARCHAR(191) NULL COMMENT 'mid de Messenger',
  created_at      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY idx_messages_conversation (conversation_id, id),
  CONSTRAINT fk_messages_conversation FOREIGN KEY (conversation_id) REFERENCES conversations (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS products (
  id                      INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  sku                     VARCHAR(40)  NOT NULL,
  name                    VARCHAR(150) NOT NULL,
  description             VARCHAR(500) NOT NULL,
  unit_label              VARCHAR(30)  NOT NULL COMMENT 'bolsa, unidad, caja, galón, par',
  unit_label_plural       VARCHAR(30)  NOT NULL,
  search_terms            VARCHAR(500) NULL COMMENT 'Sinónimos locales para la búsqueda semántica',
  price                   DECIMAL(10,2) NOT NULL,
  stock                   INT NOT NULL,
  image_file              VARCHAR(120) NULL,
  messenger_attachment_id VARCHAR(64)  NULL COMMENT 'Adjunto reutilizable ya subido a Messenger',
  active                  TINYINT(1) NOT NULL DEFAULT 1,
  created_at              DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at              DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_products_sku (sku),
  CONSTRAINT chk_products_stock CHECK (stock >= 0),
  CONSTRAINT chk_products_price CHECK (price >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS orders (
  id               BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  code             VARCHAR(30) NULL,
  customer_id      BIGINT UNSIGNED NOT NULL,
  conversation_id  BIGINT UNSIGNED NULL,
  channel          VARCHAR(20) NOT NULL,
  customer_name    VARCHAR(150) NOT NULL,
  phone            VARCHAR(20)  NOT NULL,
  delivery_address VARCHAR(255) NOT NULL,
  status           ENUM('registrado','confirmado','en_camino','entregado','cancelado') NOT NULL DEFAULT 'registrado',
  total            DECIMAL(10,2) NOT NULL,
  notes            VARCHAR(500) NULL,
  idempotency_key  CHAR(64) NOT NULL COMMENT 'Evita registrar dos veces el mismo pedido',
  created_at       DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at       DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_orders_code (code),
  UNIQUE KEY uq_orders_idempotency (idempotency_key),
  KEY idx_orders_customer (customer_id, created_at),
  KEY idx_orders_status (status, created_at),
  CONSTRAINT fk_orders_customer FOREIGN KEY (customer_id) REFERENCES customers (id),
  CONSTRAINT fk_orders_conversation FOREIGN KEY (conversation_id) REFERENCES conversations (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS order_items (
  id           BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  order_id     BIGINT UNSIGNED NOT NULL,
  product_id   INT UNSIGNED NOT NULL,
  product_name VARCHAR(150) NOT NULL COMMENT 'Copia del nombre al momento de la compra',
  quantity     INT NOT NULL,
  unit_price   DECIMAL(10,2) NOT NULL COMMENT 'Copia del precio al momento de la compra',
  subtotal     DECIMAL(10,2) NOT NULL,
  KEY idx_order_items_order (order_id),
  CONSTRAINT chk_order_items_quantity CHECK (quantity > 0),
  CONSTRAINT fk_order_items_order FOREIGN KEY (order_id) REFERENCES orders (id) ON DELETE CASCADE,
  CONSTRAINT fk_order_items_product FOREIGN KEY (product_id) REFERENCES products (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS faqs (
  id           INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  category     VARCHAR(40)  NOT NULL COMMENT 'productos | servicios | horarios | aprendida',
  question     VARCHAR(500) NOT NULL,
  answer       TEXT NOT NULL,
  source       ENUM('seed','admin') NOT NULL DEFAULT 'seed',
  content_hash CHAR(64) NOT NULL,
  indexed_at   DATETIME(3) NULL COMMENT 'Última sincronización con Milvus',
  created_at   DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at   DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_faqs_hash (content_hash)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS pending_questions (
  id              BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  customer_id     BIGINT UNSIGNED NOT NULL,
  conversation_id BIGINT UNSIGNED NULL,
  question        VARCHAR(1000) NOT NULL,
  status          ENUM('pendiente','respondida','notificada','no_entregada') NOT NULL DEFAULT 'pendiente',
  answer          TEXT NULL,
  faq_id          INT UNSIGNED NULL,
  delivery_error  VARCHAR(500) NULL,
  created_at      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  answered_at     DATETIME(3) NULL,
  notified_at     DATETIME(3) NULL,
  KEY idx_pending_questions_status (status, created_at),
  CONSTRAINT fk_pending_questions_customer FOREIGN KEY (customer_id) REFERENCES customers (id),
  CONSTRAINT fk_pending_questions_faq FOREIGN KEY (faq_id) REFERENCES faqs (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Idempotencia de webhooks: Meta puede reenviar el mismo evento; se procesa una sola vez.
CREATE TABLE IF NOT EXISTS processed_events (
  event_key   VARCHAR(191) PRIMARY KEY,
  channel     VARCHAR(20) NOT NULL,
  received_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
