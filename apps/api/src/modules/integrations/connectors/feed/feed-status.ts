import type Redis from 'ioredis';
import { z } from 'zod';

/** Resultado de la última importación de un feed. Se guarda en Redis (no hace falta tabla). */
export const FeedImportStatusSchema = z.object({
  ok: z.boolean(),
  /** Hora de la importación; es el `fetchedAt` de todas las ofertas que trajo. */
  importedAt: z.iso.datetime(),
  /** Hora de la última importación que salió bien. */
  lastSuccessAt: z.iso.datetime().nullable(),
  rows: z.number().int().nonnegative(),
  imported: z.number().int().nonnegative(),
  rejected: z.number().int().nonnegative(),
  /** Ofertas que ya no vienen en el feed y se marcaron agotadas. */
  retired: z.number().int().nonnegative(),
  /** Motivo si falló, sin URLs (pueden llevar el token del afiliado). */
  error: z.string().nullable(),
  /** Algunos rechazos de ejemplo (`línea: motivo`), para corregir el feed. */
  sampleRejections: z.array(z.string()).max(10),
});
export type FeedImportStatus = z.infer<typeof FeedImportStatusSchema>;

export const feedStatusKey = (code: string) => `feed:status:${code}`;
export const feedLockKey = (code: string) => `feed:lock:${code}`;

export async function readFeedStatus(redis: Redis, code: string): Promise<FeedImportStatus | null> {
  const raw = await redis.get(feedStatusKey(code));
  if (!raw) return null;
  try {
    const parsed = FeedImportStatusSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export async function writeFeedStatus(
  redis: Redis,
  code: string,
  status: FeedImportStatus,
): Promise<void> {
  await redis.set(feedStatusKey(code), JSON.stringify(status));
}
