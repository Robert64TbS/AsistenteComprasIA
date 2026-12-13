import type { INestApplication } from '@nestjs/common';
import { FavoriteItemSchema, SearchResponseSchema } from '@asistente-compras/shared';
import request from 'supertest';
import type { App } from 'supertest/types';
import { z } from 'zod';
import { PrismaService } from '../src/infrastructure/prisma/prisma.service';
import { registerUser } from './support/chat';
import { createTestApp, resetRedis, resetUserData } from './support/test-app';

describe('Favoritos (Fase 9)', () => {
  let app: INestApplication<App>;
  let offerIds: string[];

  beforeAll(async () => {
    app = await createTestApp();
    await resetUserData(app);
    await resetRedis(app);
    const res = await request(app.getHttpServer())
      .post('/api/v1/search')
      .send({ text: 'armario', categorySlug: 'muebles/armarios' })
      .expect(200);
    offerIds = SearchResponseSchema.parse(res.body).results.map((offer) => offer.id);
  });

  afterAll(async () => {
    await resetUserData(app);
    await app.close();
  });

  it('pide sesión', async () => {
    await request(app.getHttpServer()).get('/api/v1/favorites').expect(401);
  });

  it('guarda, lista con el cambio de precio, es idempotente y borra; cada usuario ve los suyos', async () => {
    const server = app.getHttpServer();
    const owner = await registerUser(app);
    const other = await registerUser(app);
    const [first, second] = offerIds;
    const auth = (token: string) => ({ authorization: `Bearer ${token}` });

    await request(server)
      .put(`/api/v1/favorites/${first ?? ''}`)
      .set(auth(owner.token))
      .expect(204);
    await request(server)
      .put(`/api/v1/favorites/${first ?? ''}`)
      .set(auth(owner.token))
      .expect(204);
    await request(server)
      .put(`/api/v1/favorites/${second ?? ''}`)
      .set(auth(owner.token))
      .expect(204);
    await request(server)
      .put('/api/v1/favorites/f0000000-0000-4000-8000-000000000000')
      .set(auth(owner.token))
      .expect(404);

    // La oferta bajó 10 soles desde que se guardó.
    const prisma = app.get(PrismaService);
    const offer = await prisma.productOffer.findUniqueOrThrow({ where: { id: first ?? '' } });
    await prisma.productOffer.update({
      where: { id: offer.id },
      data: { price: Number(offer.price) - 10 },
    });

    const list = z
      .array(FavoriteItemSchema)
      .parse(
        (await request(server).get('/api/v1/favorites').set(auth(owner.token)).expect(200)).body,
      );
    expect(list).toHaveLength(2);
    expect(list.find((item) => item.offer.id === first)?.priceDiff).toBe(-10);

    const othersList = await request(server)
      .get('/api/v1/favorites')
      .set(auth(other.token))
      .expect(200);
    expect(othersList.body).toEqual([]);

    await request(server)
      .delete(`/api/v1/favorites/${first ?? ''}`)
      .set(auth(owner.token))
      .expect(204);
    const after = await request(server).get('/api/v1/favorites').set(auth(owner.token)).expect(200);
    expect((after.body as unknown[]).length).toBe(1);
  });
});
