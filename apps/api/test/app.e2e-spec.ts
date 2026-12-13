import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ApiErrorResponseSchema, HealthResponseSchema } from '@asistente-compras/shared';
import type Redis from 'ioredis';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { REDIS_CLIENT } from '../src/infrastructure/redis/redis.constants';
import { setupApp } from '../src/setup-app';
import { TestErrorsController } from './support/test-errors.controller';

describe('API (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [TestErrorsController],
    }).compile();

    app = moduleRef.createNestApplication();
    setupApp(app);
    await app.init();

    // Base de Redis exclusiva de tests: se limpia para que los contadores del rate limit empiecen de cero.
    await app.get<Redis>(REDIS_CLIENT).flushdb();
  });

  afterAll(async () => {
    await app.close();
  });

  describe('GET /health', () => {
    it('responde 200 con PostgreSQL y Redis arriba', async () => {
      const res = await request(app.getHttpServer()).get('/health').expect(200);
      const body = HealthResponseSchema.parse(res.body);
      expect(body.status).toBe('ok');
      expect(body.checks.database.status).toBe('up');
      expect(body.checks.redis.status).toBe('up');
    });
  });

  describe('errores', () => {
    it('un error forzado devuelve JSON uniforme sin stack ni detalles internos', async () => {
      const res = await request(app.getHttpServer()).get('/api/v1/__test__/boom').expect(500);
      const body = ApiErrorResponseSchema.parse(res.body);
      expect(body).toEqual({
        statusCode: 500,
        code: 'INTERNAL_ERROR',
        message: 'Ocurrió un error inesperado',
        requestId: res.headers['x-request-id'],
      });
      const raw = JSON.stringify(res.body);
      expect(raw).not.toMatch(/stack|SELECT|10\.0\.0\.5|at .*\.ts/);
    });

    it('una ruta inexistente devuelve 404 uniforme', async () => {
      const res = await request(app.getHttpServer()).get('/api/v1/no-existe').expect(404);
      expect(ApiErrorResponseSchema.parse(res.body).code).toBe('NOT_FOUND');
    });

    it('reutiliza un x-request-id válido que manda el cliente', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/no-existe')
        .set('x-request-id', 'cliente-123')
        .expect(404);
      expect(res.headers['x-request-id']).toBe('cliente-123');
      expect(ApiErrorResponseSchema.parse(res.body).requestId).toBe('cliente-123');
    });

    it('JSON mal formado devuelve 400 uniforme', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/__test__/things')
        .set('content-type', 'application/json')
        .send('{"email": ')
        .expect(400);
      expect(ApiErrorResponseSchema.parse(res.body).code).toBe('BAD_REQUEST');
    });
  });

  describe('ValidationPipe global', () => {
    it('rechaza datos inválidos con VALIDATION_ERROR y la lista de campos', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/__test__/things')
        .send({ email: 'no-es-email', quantity: 0 })
        .expect(400);
      const body = ApiErrorResponseSchema.parse(res.body);
      expect(body.code).toBe('VALIDATION_ERROR');
      expect(body.details?.some((d) => d.startsWith('email:'))).toBe(true);
      expect(body.details?.some((d) => d.startsWith('quantity:'))).toBe(true);
    });

    it('rechaza propiedades no declaradas en el DTO', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/__test__/things')
        .send({ email: 'a@b.pe', quantity: 1, isAdmin: true })
        .expect(400);
      expect(ApiErrorResponseSchema.parse(res.body).details).toEqual(
        expect.arrayContaining([expect.stringContaining('isAdmin')]),
      );
    });

    it('acepta datos válidos', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/__test__/things')
        .send({ email: 'a@b.pe', quantity: 2 })
        .expect(201, { email: 'a@b.pe', quantity: 2 });
    });
  });

  describe('seguridad HTTP', () => {
    it('aplica cabeceras de helmet', async () => {
      const res = await request(app.getHttpServer()).get('/health');
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['x-powered-by']).toBeUndefined();
    });

    it('permite CORS solo al origen configurado', async () => {
      const allowed = await request(app.getHttpServer())
        .get('/health')
        .set('origin', 'http://localhost:5173');
      expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:5173');

      const denied = await request(app.getHttpServer())
        .get('/health')
        .set('origin', 'https://evil.example.com');
      expect(denied.headers['access-control-allow-origin']).toBeUndefined();
    });

    it('limita peticiones con contadores en Redis y responde 429 uniforme', async () => {
      const server = app.getHttpServer();
      await request(server).get('/api/v1/__test__/limited').expect(200);
      await request(server).get('/api/v1/__test__/limited').expect(200);
      const res = await request(server).get('/api/v1/__test__/limited').expect(429);
      expect(ApiErrorResponseSchema.parse(res.body).code).toBe('TOO_MANY_REQUESTS');

      const keys = await app.get<Redis>(REDIS_CLIENT).keys('*');
      expect(keys.length).toBeGreaterThan(0);
    });
  });
});
