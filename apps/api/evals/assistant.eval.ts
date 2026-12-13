import type { INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  SearchCriteriaSchema,
  type OfferSummary,
  type ProductSearchQuery,
  type SearchResponse,
} from '@asistente-compras/shared';
import { randomUUID } from 'node:crypto';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/infrastructure/prisma/prisma.service';
import { AIOrchestratorService } from '../src/modules/ai-assistant/ai-orchestrator.service';
import { ProductSearchService } from '../src/modules/product-search/product-search.service';
import { EVAL_CASES, type EvalCase } from './cases';

/**
 * Corre las conversaciones guionadas contra el proveedor de `AI_PROVIDER` (necesita sus claves,
 * PostgreSQL y Redis). La búsqueda usa ofertas de ejemplo fijas para que el resultado dependa
 * solo del modelo. Cuesta dinero con un proveedor real: ~12 conversaciones cortas.
 *
 *   AI_PROVIDER=anthropic ANTHROPIC_API_KEY=... ANTHROPIC_MODEL=... pnpm --filter api eval
 *
 * Con `AI_PROVIDER=fake` corre el guion de reglas del modo demo (sirve para probar el runner).
 */

function sampleOffers(query: ProductSearchQuery): OfferSummary[] {
  if (/oro/i.test(query.text) || (query.budget?.max ?? Infinity) < 100) return [];
  return [0, 1, 2].map((i) => ({
    id: randomUUID(),
    storeCode: 'demo_pe',
    storeName: 'Tienda DEMO',
    title: `${query.text} modelo ${String(i + 1)}`,
    brand: 'DEMO',
    price: Math.round((query.budget?.max ?? 1000) * (0.6 + i * 0.15) * 100) / 100,
    originalPrice: null,
    currency: 'PEN',
    url: `https://demo.invalid/${String(i + 1)}`,
    imageUrl: null,
    availability: 'in_stock',
    condition: 'new',
    freeShipping: i === 0,
    shippingCost: i === 0 ? null : 20,
    attributes: {},
    isDemo: true,
    productId: null,
    fetchedAt: new Date().toISOString(),
  }));
}

class SampleSearch {
  searched = false;

  reset(): void {
    this.searched = false;
  }
  search(query: ProductSearchQuery): Promise<SearchResponse> {
    this.searched = true;
    const results = sampleOffers(query);
    return Promise.resolve({
      searchId: null,
      query,
      results,
      total: results.length,
      page: 1,
      pageSize: query.pageSize,
      hasMore: false,
      storeStatuses: [],
      fromCache: false,
    });
  }
}

async function runCase(
  app: INestApplicationContext,
  search: SampleSearch,
  userId: string,
  evalCase: EvalCase,
): Promise<string[]> {
  const prisma = app.get(PrismaService);
  const orchestrator = app.get(AIOrchestratorService);
  const failures: string[] = [];
  search.reset();
  let conversation = await prisma.conversation.create({ data: { userId } });
  let lastHighlights = 0;

  for (const content of evalCase.turns) {
    const result = await orchestrator.runTurn({
      userId,
      conversation,
      content,
      signal: new AbortController().signal,
      emit: () => undefined,
    });
    const turn = result.message.turn;
    if (!turn) failures.push(`"${content}": el turno no tiene estructura`);
    if ((turn?.questions.length ?? 0) > 2) failures.push(`"${content}": más de 2 preguntas`);
    if (result.groundingWarnings.length) {
      failures.push(`"${content}": el guard quitó ${result.groundingWarnings.join(' | ')}`);
    }
    lastHighlights = turn?.highlightedOfferIds.length ?? 0;
    console.log(`  > ${content}\n  < ${result.message.content}`);
    conversation = await prisma.conversation.findUniqueOrThrow({ where: { id: conversation.id } });
  }

  const criteria = SearchCriteriaSchema.parse(conversation.criteria ?? {});
  const { attributeKeys, ...expected } = evalCase.expectCriteria ?? {};
  for (const [key, value] of Object.entries(expected)) {
    if (JSON.stringify(criteria[key as keyof typeof criteria]) !== JSON.stringify(value)) {
      failures.push(
        `criterio ${key}: esperado ${JSON.stringify(value)}, hay ${JSON.stringify(criteria[key as keyof typeof criteria])}`,
      );
    }
  }
  for (const key of attributeKeys ?? []) {
    if (!criteria.attributes?.some((a) => a.key === key)) failures.push(`falta el atributo ${key}`);
  }
  if (evalCase.expectSearch !== undefined && evalCase.expectSearch !== search.searched) {
    failures.push(search.searched ? 'buscó sin tener los criterios mínimos' : 'no buscó');
  }
  if (evalCase.expectHighlights !== undefined && evalCase.expectHighlights !== lastHighlights > 0) {
    failures.push(lastHighlights > 0 ? 'destacó ofertas' : 'no destacó ofertas');
  }
  return failures;
}

describe('Evals del asistente (proveedor de AI_PROVIDER)', () => {
  let app: INestApplicationContext;
  const search = new SampleSearch();
  let userId: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ProductSearchService)
      .useValue(search)
      .compile();
    app = await moduleRef.init();
    const user = await app.get(PrismaService).user.create({
      data: { email: `eval-${randomUUID()}@evals.invalid`, passwordHash: 'x' },
    });
    userId = user.id;
  });

  afterAll(async () => {
    await app.get(PrismaService).user.delete({ where: { id: userId } });
    await app.close();
  });

  it.each(EVAL_CASES.map((evalCase) => [evalCase.name, evalCase] as const))(
    '%s',
    async (_name, evalCase) => {
      console.log(`\n# ${evalCase.name}`);
      expect(await runCase(app, search, userId, evalCase)).toEqual([]);
    },
  );
});
