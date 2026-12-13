import { Body, Controller, HttpCode, HttpStatus, Post, Req, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  ProductSearchQuerySchema,
  type ProductSearchQuery,
  type SearchResponse,
} from '@asistente-compras/shared';
import type { Request } from 'express';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { CurrentUser, OptionalAuthGuard } from '../../infrastructure/auth/auth.guards';
import type { AuthUser } from '../../infrastructure/auth/access-token.service';
import { ProductSearchService } from './product-search.service';

/** Búsqueda del catálogo. Pública (D3); con sesión se asocia al usuario. */
@Controller('search')
export class SearchController {
  constructor(private readonly search: ProductSearchService) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  @UseGuards(OptionalAuthGuard)
  // Cada búsqueda nueva consulta tiendas externas: límite más estricto que el global.
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async run(
    @Body(new ZodValidationPipe(ProductSearchQuerySchema)) query: ProductSearchQuery,
    @CurrentUser() user: AuthUser | undefined,
    @Req() request: Request,
  ): Promise<SearchResponse> {
    const controller = new AbortController();
    request.on('close', () => {
      if (!request.complete) controller.abort();
    });
    return this.search.search(query, {
      userId: user?.id,
      source: 'catalog',
      signal: controller.signal,
      requestId: typeof request.id === 'string' ? request.id : undefined,
    });
  }
}
