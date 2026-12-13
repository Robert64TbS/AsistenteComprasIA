// Los e2e usan PostgreSQL y Redis reales. Por defecto apuntan a los de docker compose
// (puertos publicados en localhost) y a la base 15 de Redis para no mezclar con desarrollo.
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL ??= 'postgresql://postgres:postgres@localhost:5432/asistente';
process.env.REDIS_URL ??= 'redis://localhost:6379/15';
process.env.CORS_ORIGIN ??= 'http://localhost:5173';
process.env.LOG_LEVEL ??= 'silent';
process.env.JWT_ACCESS_SECRET ??= 'secreto-solo-para-tests-e2e-0123456789abcdef';
