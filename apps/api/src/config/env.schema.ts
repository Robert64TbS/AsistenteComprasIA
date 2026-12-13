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

/**
 * Variables de entorno de la API. Si falta una obligatoria o tiene un formato inválido,
 * la aplicación no arranca (ARCHITECTURE.md §7).
 */
export const envSchema = z.object({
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
