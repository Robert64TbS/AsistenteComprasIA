import { z } from 'zod';

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

const requiredString = (name: string) =>
  z
    .string({ error: `${name} es obligatoria` })
    .trim()
    .min(1, `${name} es obligatoria`);

/** "true"/"false" (también 1/0) a booleano. `z.coerce.boolean` daría `true` para "false". */
export const booleanFlag = z
  .enum(['true', 'false', '1', '0'], { error: 'Debe ser true o false' })
  .transform((value) => value === 'true' || value === '1');

/** Cadena opcional: vacía o solo espacios cuenta como no definida (`.env` con `CLAVE=`). */
const optionalString = z
  .string()
  .trim()
  .optional()
  .transform((value) => (value ? value : undefined));

/** Precio en USD por millón de tokens, por modelo (AI_ARCHITECTURE.md §9). */
export const aiPricingSchema = z.record(
  z.string().min(1),
  z.object({
    input: z.number().nonnegative(),
    output: z.number().nonnegative(),
    cachedInput: z.number().nonnegative().optional(),
  }),
);
export type AiPricing = z.infer<typeof aiPricingSchema>;

const aiPricingJson = optionalString.transform((value, ctx) => {
  if (!value) return {};
  try {
    const parsed = aiPricingSchema.safeParse(JSON.parse(value));
    if (parsed.success) return parsed.data;
  } catch {
    // se reporta abajo
  }
  ctx.addIssue({
    code: 'custom',
    message: 'AI_PRICING_JSON debe ser un JSON {"modelo": {"input": n, "output": n}}',
  });
  return z.NEVER;
});

/**
 * Variables de entorno de la API. Si falta una obligatoria o tiene un formato inválido,
 * la aplicación no arranca (ARCHITECTURE.md §7).
 */
const baseEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: requiredString('DATABASE_URL').pipe(
    z.url({ protocol: /^postgres(ql)?$/, error: 'DATABASE_URL debe ser una URL postgresql://' }),
  ),
  REDIS_URL: requiredString('REDIS_URL').pipe(
    z.url({ protocol: /^rediss?$/, error: 'REDIS_URL debe ser una URL redis:// o rediss://' }),
  ),
  CORS_ORIGIN: requiredString('CORS_ORIGIN').transform((value, ctx) => {
    const origins = value
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean);
    for (const origin of origins) {
      if (!z.url({ protocol: /^https?$/ }).safeParse(origin).success) {
        ctx.addIssue({ code: 'custom', message: `CORS_ORIGIN contiene un origen inválido` });
        return z.NEVER;
      }
    }
    return origins;
  }),
  LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
  THROTTLE_TTL_MS: z.coerce.number().int().positive().default(60_000),
  THROTTLE_LIMIT: z.coerce.number().int().positive().default(100),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),

  // ─── Auth (Fase 2) ───
  JWT_ACCESS_SECRET: requiredString('JWT_ACCESS_SECRET').pipe(
    z.string().min(32, 'JWT_ACCESS_SECRET debe tener al menos 32 caracteres'),
  ),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  /** Cookie del refresh token con `Secure`. Por defecto activo salvo en development y test. */
  COOKIE_SECURE: booleanFlag.optional(),

  // ─── IA (Fase 3) ───
  /** `fake` = asistente de demostración sin red (por defecto, para desarrollo y tests). */
  AI_PROVIDER: z.enum(['openai', 'anthropic', 'fake']).default('fake'),
  OPENAI_API_KEY: optionalString,
  OPENAI_MODEL: optionalString,
  OPENAI_MODEL_CHEAP: optionalString,
  ANTHROPIC_API_KEY: optionalString,
  ANTHROPIC_MODEL: optionalString,
  ANTHROPIC_MODEL_CHEAP: optionalString,
  /** Esfuerzo de razonamiento que se pide al modelo. Sin valor, el del modelo. */
  AI_EFFORT: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.enum(['low', 'medium', 'high']).optional(),
  ),
  /** Incluye los tokens de razonamiento de los modelos que piensan antes de responder. */
  AI_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(256).max(64_000).default(4096),
  AI_MAX_CONTEXT_MESSAGES: z.coerce.number().int().min(2).max(100).default(20),
  AI_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).max(600_000).default(30_000),
  AI_DAILY_TOKEN_BUDGET_USER: z.coerce.number().int().positive().default(200_000),
  AI_DAILY_TOKEN_BUDGET_GLOBAL: z.coerce.number().int().positive().default(5_000_000),
  AI_PRICING_JSON: aiPricingJson,

  // ─── Búsqueda (Fase 5) ───
  /** Tienda DEMO (D2). Por defecto activa salvo en producción. */
  ENABLE_DEMO_STORE: booleanFlag.optional(),
  /** Tiempo máximo por tienda, reintentos incluidos (ARCHITECTURE.md §5.1). */
  SEARCH_STORE_TIMEOUT_MS: z.coerce.number().int().min(500).max(30_000).default(6000),
  /** Reintentos ante errores transitorios (5xx, 429, red). Nunca en 4xx. */
  SEARCH_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(2),
  SEARCH_MAX_RESULTS_PER_STORE: z.coerce.number().int().min(1).max(200).default(48),
  SEARCH_CACHE_TTL_SECONDS: z.coerce.number().int().min(0).max(86_400).default(600),
  /** Fallos seguidos que abren el circuit breaker de una tienda. */
  CIRCUIT_FAILURE_THRESHOLD: z.coerce.number().int().min(1).max(100).default(3),
  CIRCUIT_OPEN_SECONDS: z.coerce.number().int().min(10).max(86_400).default(300),

  // ─── Mercado Libre (Fase 6) ───
  /** Credenciales de la app de ML Developers. Sin ellas la tienda sale como "no configurada". */
  ML_CLIENT_ID: optionalString,
  ML_CLIENT_SECRET: optionalString,
  ML_SITE_ID: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .default('MPE'),
  ML_API_BASE_URL: z.url({ protocol: /^https?$/ }).default('https://api.mercadolibre.com'),
  /** Límite propio de peticiones por segundo a ML (el real no está publicado). */
  ML_MAX_RPS: z.coerce.number().int().min(1).max(50).default(5),
  /** `/sites/{id}/search` devuelve 403 a apps comunes (INTEGRATIONS.md §2.1). */
  ML_PUBLIC_SEARCH_ENABLED: booleanFlag.default(false),
  /** Productos de catálogo que se consultan por búsqueda (cada uno es una petición más). */
  ML_CATALOG_PRODUCTS_PER_SEARCH: z.coerce.number().int().min(1).max(20).default(6),
  ML_ITEMS_PER_PRODUCT: z.coerce.number().int().min(1).max(20).default(5),
});

export const envSchema = baseEnvSchema.superRefine((env, ctx) => {
  const requireFor = (provider: string, keys: (keyof typeof env)[]) => {
    for (const key of keys) {
      if (!env[key]) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: `${key} es obligatoria con AI_PROVIDER=${provider}`,
        });
      }
    }
  };
  if (env.AI_PROVIDER === 'openai') requireFor('openai', ['OPENAI_API_KEY', 'OPENAI_MODEL']);
  if (env.AI_PROVIDER === 'anthropic')
    requireFor('anthropic', ['ANTHROPIC_API_KEY', 'ANTHROPIC_MODEL']);
  if (env.AI_PROVIDER === 'fake' && env.NODE_ENV === 'production') {
    ctx.addIssue({
      code: 'custom',
      path: ['AI_PROVIDER'],
      message: 'AI_PROVIDER=fake no está permitido en producción',
    });
  }
});

export type Env = z.infer<typeof envSchema>;

/**
 * Función `validate` de `@nestjs/config`. Lanza un error que lista las variables con problema,
 * sin mostrar sus valores (pueden ser secretos).
 */
export function validateEnv(raw: Record<string, unknown>): Env {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(raíz)'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Configuración inválida, la API no puede arrancar:\n${problems}`);
  }
  return result.data;
}
