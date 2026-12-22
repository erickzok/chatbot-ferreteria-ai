// Carga y valida las variables de entorno una sola vez. Si falta algo crítico, el proceso no arranca
// (falla rápido y con un mensaje claro en lugar de errores difusos en tiempo de ejecución).
import 'dotenv/config';
import { z } from 'zod';

const bool = z
  .enum(['true', 'false', '1', '0'])
  .default('false')
  .transform((v) => v === 'true' || v === '1');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  PUBLIC_BASE_URL: z.string().url().optional(),
  BUSINESS_NAME: z.string().default('Ferretería El Constructor'),
  MEDIA_DIR: z.string().default('storage/media'),

  OPENAI_API_KEY: z.string().min(20, 'OPENAI_API_KEY es obligatoria'),
  OPENAI_CHAT_MODEL: z.string().default('gpt-5.4-mini'),
  OPENAI_REASONING_EFFORT: z.enum(['none', 'minimal', 'low', 'medium', 'high']).default('low'),
  OPENAI_FAST_MODEL: z.string().default('gpt-5.4-nano'),
  OPENAI_EMBEDDING_MODEL: z.string().default('text-embedding-3-small'),
  OPENAI_EMBEDDING_DIM: z.coerce.number().int().positive().default(1536),
  OPENAI_TRANSCRIBE_MODEL: z.string().default('gpt-4o-mini-transcribe'),
  OPENAI_TTS_MODEL: z.string().default('gpt-4o-mini-tts'),
  OPENAI_TTS_VOICE: z.string().default('coral'),
  OPENAI_IMAGE_MODEL: z.string().default('gpt-image-2'),
  OPENAI_TIMEOUT_MS: z.coerce.number().int().positive().default(60_000),

  MYSQL_HOST: z.string().default('127.0.0.1'),
  MYSQL_PORT: z.coerce.number().int().positive().default(3308),
  MYSQL_DATABASE: z.string().default('ferreteria'),
  MYSQL_USER: z.string().default('ferreteria_app'),
  MYSQL_PASSWORD: z.string().min(1, 'MYSQL_PASSWORD es obligatoria'),
  MYSQL_POOL_SIZE: z.coerce.number().int().positive().default(10),
  // TLS hacia MySQL (requerido por caching_sha2_password). En local el certificado es autofirmado.
  MYSQL_SSL: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
  MYSQL_SSL_REJECT_UNAUTHORIZED: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),

  MILVUS_ADDRESS: z.string().default('127.0.0.1:19530'),
  MILVUS_TOKEN: z.string().optional(),

  META_GRAPH_VERSION: z.string().default('v27.0'),
  META_PAGE_ID: z.string().optional(),
  META_PAGE_ACCESS_TOKEN: z.string().optional(),
  META_APP_SECRET: z.string().optional(),
  META_VERIFY_TOKEN: z.string().optional(),

  ADMIN_API_KEY: z.string().min(16, 'ADMIN_API_KEY debe tener al menos 16 caracteres'),
  CHAT_API_KEY: z.string().optional(),
  DEMO_ENABLED: bool,

  AGENT_MAX_ITERATIONS: z.coerce.number().int().positive().default(8),
  HISTORY_SUMMARY_TRIGGER: z.coerce.number().int().positive().default(24),
  HISTORY_KEEP_LAST: z.coerce.number().int().positive().default(10),
  CONVERSATION_IDLE_HOURS: z.coerce.number().positive().default(24),
  MESSAGE_DEBOUNCE_MS: z.coerce.number().int().nonnegative().default(2000),
  FAQ_MIN_SCORE: z.coerce.number().min(0).max(1).default(0.3),
  PRODUCT_MIN_SCORE: z.coerce.number().min(0).max(1).default(0.3),
  MEMORY_MIN_SCORE: z.coerce.number().min(0).max(1).default(0.35),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  const detalle = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
  // eslint-disable-next-line no-console
  console.error(`Configuración inválida:\n${detalle}`);
  process.exit(1);
}

export const env = Object.freeze(parsed.data);

/** Indica si el canal de Messenger tiene todo lo necesario para operar. */
export const messengerEnabled = Boolean(env.META_PAGE_ACCESS_TOKEN && env.META_APP_SECRET && env.META_VERIFY_TOKEN);
