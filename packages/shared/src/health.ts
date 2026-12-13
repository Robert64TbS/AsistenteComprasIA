import { z } from 'zod';

export const HealthCheckStatusSchema = z.enum(['up', 'down']);

export const HealthResponseSchema = z.object({
  status: z.enum(['ok', 'error']),
  checks: z.object({
    database: z.object({
      status: HealthCheckStatusSchema,
      latencyMs: z.number().int().nonnegative(),
    }),
    redis: z.object({ status: HealthCheckStatusSchema, latencyMs: z.number().int().nonnegative() }),
  }),
  timestamp: z.iso.datetime(),
});

export type HealthCheckStatus = z.infer<typeof HealthCheckStatusSchema>;
export type HealthResponse = z.infer<typeof HealthResponseSchema>;
