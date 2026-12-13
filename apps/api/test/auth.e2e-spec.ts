import type { INestApplication } from '@nestjs/common';
import {
  ApiErrorResponseSchema,
  AuthResponseSchema,
  UserProfileSchema,
} from '@asistente-compras/shared';
import request from 'supertest';
import type { App } from 'supertest/types';
import { PrismaService } from '../src/infrastructure/prisma/prisma.service';
import { createTestApp, resetRedis, resetUserData } from './support/test-app';

const REFRESH_PATH = '/api/v1/auth/refresh';

function refreshCookie(res: request.Response): string {
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  const cookie = raw?.find((c) => c.startsWith('refresh_token='));
  if (!cookie) throw new Error('La respuesta no trae la cookie refresh_token');
  return cookie;
}

/** `refresh_token=abc; Path=...` → `refresh_token=abc` (lo que manda el navegador). */
function cookiePair(setCookie: string): string {
  return setCookie.split(';')[0] ?? '';
}

describe('Auth (e2e, PostgreSQL real)', () => {
  let app: INestApplication<App>;
  const user = { email: 'Ana@Correo.pe', password: 'contraseña-segura', name: 'Ana' };

  beforeAll(async () => {
    app = await createTestApp();
    await resetUserData(app);
  });

  beforeEach(async () => {
    await resetRedis(app);
  });

  afterAll(async () => {
    await resetUserData(app);
    await app.close();
  });

  it('registra un usuario, normaliza el correo y deja el refresh token en cookie httpOnly', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send(user)
      .expect(201);
    const body = AuthResponseSchema.parse(res.body);
    expect(body.user.email).toBe('ana@correo.pe');
    expect(body.user.role).toBe('USER');
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|refresh/i);

    const cookie = refreshCookie(res);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Path=\/api\/v1\/auth/);

    const stored = await app
      .get(PrismaService)
      .user.findUniqueOrThrow({ where: { email: 'ana@correo.pe' } });
    expect(stored.passwordHash).toMatch(/^\$argon2id\$/);
  });

  it('no permite registrar dos veces el mismo correo', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ ...user, email: 'ana@correo.pe' })
      .expect(409);
    expect(ApiErrorResponseSchema.parse(res.body).code).toBe('EMAIL_ALREADY_REGISTERED');
  });

  it('valida el body con el esquema de shared (ZodValidationPipe)', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email: 'no-es-correo', password: 'corta' })
      .expect(400);
    const body = ApiErrorResponseSchema.parse(res.body);
    expect(body.code).toBe('VALIDATION_ERROR');
    expect(body.details?.some((d) => d.startsWith('email:'))).toBe(true);
    expect(body.details?.some((d) => d.startsWith('password:'))).toBe(true);
  });

  it('rechaza credenciales incorrectas con el mismo error para correo y contraseña', async () => {
    const wrongPassword = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: user.email, password: 'otra-cosa' })
      .expect(401);
    const unknownEmail = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'nadie@correo.pe', password: 'otra-cosa' })
      .expect(401);
    expect(ApiErrorResponseSchema.parse(wrongPassword.body).code).toBe('INVALID_CREDENTIALS');
    expect(ApiErrorResponseSchema.parse(unknownEmail.body).message).toBe(
      ApiErrorResponseSchema.parse(wrongPassword.body).message,
    );
  });

  it('login devuelve un access token que abre rutas protegidas', async () => {
    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: user.email, password: user.password })
      .expect(200);
    const { accessToken } = AuthResponseSchema.parse(login.body);

    const me = await request(app.getHttpServer())
      .get('/api/v1/users/me')
      .set('authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(UserProfileSchema.parse(me.body).email).toBe('ana@correo.pe');

    await request(app.getHttpServer())
      .patch('/api/v1/users/me/preferences')
      .set('authorization', `Bearer ${accessToken}`)
      .send({ district: 'Los Olivos' })
      .expect(200)
      .expect((res) => {
        expect(UserProfileSchema.parse(res.body).preferences).toEqual({ district: 'Los Olivos' });
      });
  });

  it('las rutas protegidas responden 401 sin token o con un token manipulado', async () => {
    const missing = await request(app.getHttpServer()).get('/api/v1/users/me').expect(401);
    expect(ApiErrorResponseSchema.parse(missing.body).code).toBe('UNAUTHORIZED');

    const tampered = await request(app.getHttpServer())
      .get('/api/v1/users/me')
      .set('authorization', 'Bearer eyJhbGciOiJub25lIn0.eyJzdWIiOiJ4In0.')
      .expect(401);
    expect(ApiErrorResponseSchema.parse(tampered.body).code).toBe('INVALID_TOKEN');
  });

  it('refresh rota el token y reutilizar uno viejo revoca toda la familia', async () => {
    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: user.email, password: user.password })
      .expect(200);
    const first = cookiePair(refreshCookie(login));

    const rotated = await request(app.getHttpServer())
      .post(REFRESH_PATH)
      .set('cookie', first)
      .expect(200);
    AuthResponseSchema.parse(rotated.body);
    const second = cookiePair(refreshCookie(rotated));
    expect(second).not.toBe(first);

    // Alguien reutiliza el token ya rotado: se rechaza...
    const reuse = await request(app.getHttpServer())
      .post(REFRESH_PATH)
      .set('cookie', first)
      .expect(401);
    expect(ApiErrorResponseSchema.parse(reuse.body).code).toBe('INVALID_REFRESH_TOKEN');

    // ...y el token legítimo más nuevo también queda revocado.
    await request(app.getHttpServer()).post(REFRESH_PATH).set('cookie', second).expect(401);
  });

  it('logout revoca la sesión y borra la cookie', async () => {
    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: user.email, password: user.password })
      .expect(200);
    const cookie = cookiePair(refreshCookie(login));

    const logout = await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .set('cookie', cookie)
      .expect(204);
    expect(refreshCookie(logout)).toMatch(/refresh_token=;/);

    await request(app.getHttpServer()).post(REFRESH_PATH).set('cookie', cookie).expect(401);
  });

  it('refresh sin cookie responde 401', async () => {
    await request(app.getHttpServer()).post(REFRESH_PATH).expect(401);
  });

  it('limita los intentos de login (fuerza bruta)', async () => {
    const server = app.getHttpServer();
    const attempts = Array.from({ length: 10 }, () =>
      request(server).post('/api/v1/auth/login').send({ email: user.email, password: 'x' }),
    );
    await Promise.all(attempts);
    const res = await request(server)
      .post('/api/v1/auth/login')
      .send({ email: user.email, password: 'x' })
      .expect(429);
    expect(ApiErrorResponseSchema.parse(res.body).code).toBe('TOO_MANY_REQUESTS');
  });
});
