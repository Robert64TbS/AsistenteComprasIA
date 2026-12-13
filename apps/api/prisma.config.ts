import { defineConfig } from 'prisma/config';

// Prisma 7 no lee .env por su cuenta: DATABASE_URL llega del entorno (docker compose, CI)
// o de `node --env-file`. `prisma generate` no la necesita.
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    url: process.env['DATABASE_URL'] ?? '',
  },
});
