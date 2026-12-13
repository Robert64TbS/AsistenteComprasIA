import { Injectable, Logger } from '@nestjs/common';
import {
  normalizeBrandKey,
  normalizeColor,
  normalizeGtin,
  normalizeMaterial,
  normalizeModelKey,
  type NormalizedOffer,
} from '@asistente-compras/shared';
import type { Prisma } from '../../../infrastructure/prisma/generated/client';
import { PrismaService } from '../../../infrastructure/prisma/prisma.service';
import { compareSpecs, RELATION_RULES, type Spec } from './relation-rules';

type Tx = Prisma.TransactionClient;

export type MatchMethodName = 'GTIN' | 'STORE_CATALOG_ID' | 'BRAND_MODEL';

export interface MatchResult {
  productId: string;
  variantId: string | null;
  method: MatchMethodName;
}

/** Color normalizado de la oferta, si la tienda lo informa. */
export function offerColor(offer: NormalizedOffer): string | null {
  const color = offer.attributes.find((a) => a.key === 'color')?.valueText;
  return normalizeColor(color);
}

/** Valor comparable de un atributo para las reglas de relación (texto plegado o número). */
function specValue(key: string, valueText: string | null, valueNumber: number | null) {
  if (valueNumber !== null) return valueNumber;
  if (valueText === null) return undefined;
  if (key === 'material') return normalizeMaterial(valueText) ?? undefined;
  if (key === 'color') return normalizeColor(valueText) ?? undefined;
  return valueText.trim().toLowerCase();
}

const CANDIDATES_PER_CATEGORY = 200;
const RELATION_WINDOW_DAYS = 30;

/**
 * Matching de ofertas a productos (DATABASE_DESIGN.md §5, Fase 7). Orden, de más a menos
 * fiable: GTIN → ID de catálogo de la misma tienda → marca + modelo normalizados. Dos colores
 * del mismo modelo son el mismo `Product` y **distintas** `ProductVariant`. Sin marca+modelo ni
 * GTIN la oferta queda sin producto: nunca se adivina por el título.
 */
@Injectable()
export class ProductMatchingService {
  private readonly logger = new Logger(ProductMatchingService.name);
  private categoryIds: { at: number; bySlug: Map<string, string> } | null = null;

  constructor(private readonly prisma: PrismaService) {}

  /** Asigna producto y variante a la oferta ya guardada (dentro de la transacción del upsert). */
  async matchOffer(
    tx: Tx,
    offer: NormalizedOffer,
    offerId: string,
    storeId: string,
  ): Promise<MatchResult | null> {
    const result = await this.resolve(tx, offer, offerId, storeId);
    await tx.productOffer.update({
      where: { id: offerId },
      data: { productId: result?.productId ?? null, variantId: result?.variantId ?? null },
    });
    return result;
  }

  private async resolve(
    tx: Tx,
    offer: NormalizedOffer,
    offerId: string,
    storeId: string,
  ): Promise<MatchResult | null> {
    const gtin = normalizeGtin(offer.gtin);
    const brandKey = normalizeBrandKey(offer.brand);
    const modelKey = normalizeModelKey(offer.model);
    const color = offerColor(offer);

    // 1. GTIN: identifica la variante exacta, en cualquier tienda.
    if (gtin) {
      const variant = await tx.productVariant.findUnique({
        where: { gtin },
        select: {
          id: true,
          productId: true,
          product: { select: { brandKey: true, modelKey: true } },
        },
      });
      if (variant) {
        const product = variant.product;
        if (
          brandKey &&
          modelKey &&
          (product.brandKey !== brandKey || product.modelKey !== modelKey)
        ) {
          // El GTIN manda; la diferencia queda registrada para revisar la calidad del dato.
          this.logger.warn(
            {
              offerId,
              gtin,
              brandKey,
              modelKey,
              productBrandKey: product.brandKey,
              productModelKey: product.modelKey,
            },
            'GTIN conocido con otra marca/modelo; se usa el del GTIN',
          );
        }
        return { productId: variant.productId, variantId: variant.id, method: 'GTIN' };
      }
    }

    // 2. ID de catálogo de la misma tienda (p. ej. producto de catálogo de ML).
    if (offer.externalProductId) {
      const sibling = await tx.productOffer.findFirst({
        where: {
          storeId,
          externalProductId: offer.externalProductId,
          productId: { not: null },
          id: { not: offerId },
        },
        select: { productId: true, variantId: true },
        orderBy: { updatedAt: 'desc' },
      });
      if (sibling?.productId) {
        const variantId =
          sibling.variantId ?? (await this.findOrCreateVariant(tx, sibling.productId, gtin, color));
        return { productId: sibling.productId, variantId, method: 'STORE_CATALOG_ID' };
      }
    }

    // 3. Marca + modelo normalizados. Con solo GTIN (sin marca/modelo) también se crea producto.
    let productId: string;
    if (brandKey && modelKey) {
      const categoryId = await this.categoryId(offer.categorySlug);
      const product = await tx.product.upsert({
        where: { brandKey_modelKey: { brandKey, modelKey } },
        create: {
          name: offer.title,
          brand: offer.brand,
          model: offer.model,
          brandKey,
          modelKey,
          categoryId,
        },
        update: {},
        select: { id: true, categoryId: true },
      });
      if (!product.categoryId && categoryId) {
        await tx.product.update({ where: { id: product.id }, data: { categoryId } });
      }
      productId = product.id;
    } else if (gtin) {
      const product = await tx.product.create({
        data: {
          name: offer.title,
          brand: offer.brand,
          model: offer.model,
          categoryId: await this.categoryId(offer.categorySlug),
        },
        select: { id: true },
      });
      productId = product.id;
    } else {
      return null;
    }
    const variantId = await this.findOrCreateVariant(tx, productId, gtin, color);
    return {
      productId,
      variantId,
      method: gtin && !(brandKey && modelKey) ? 'GTIN' : 'BRAND_MODEL',
    };
  }

  /**
   * Variante por GTIN o, si no hay, por color. Sin ninguno de los dos la oferta queda en el
   * producto sin variante (no se puede saber cuál es).
   */
  private async findOrCreateVariant(
    tx: Tx,
    productId: string,
    gtin: string | null,
    color: string | null,
  ): Promise<string | null> {
    const attributes = color ? { color } : {};
    const label = color ?? 'Única';
    if (gtin) {
      const variant = await tx.productVariant.upsert({
        where: { gtin },
        create: { productId, gtin, label, attributes },
        update: {},
        select: { id: true },
      });
      return variant.id;
    }
    if (!color) return null;
    const existing = await tx.productVariant.findFirst({
      where: { productId, attributes: { path: ['color'], equals: color } },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });
    if (existing) return existing.id;
    const created = await tx.productVariant.create({
      data: { productId, gtin: null, label, attributes },
      select: { id: true },
    });
    return created.id;
  }

  private async categoryId(slug: string | null): Promise<string | null> {
    if (!slug) return null;
    if (!this.categoryIds || Date.now() - this.categoryIds.at > 5 * 60_000) {
      const rows = await this.prisma.category.findMany({ select: { id: true, slug: true } });
      this.categoryIds = { at: Date.now(), bySlug: new Map(rows.map((row) => [row.slug, row.id])) };
    }
    return this.categoryIds.bySlug.get(slug) ?? null;
  }

  /**
   * Recalcula las relaciones EQUIVALENT/ALTERNATIVE de estos productos contra los de su
   * categoría vistos en los últimos 30 días. No toca relaciones MANUAL ni de otros métodos.
   * Corre fuera de la búsqueda: un error aquí solo se registra.
   */
  async refreshRelations(productIds: readonly string[]): Promise<number> {
    if (productIds.length === 0) return 0;
    const since = new Date(Date.now() - RELATION_WINDOW_DAYS * 86_400_000);
    const products = await this.prisma.product.findMany({
      where: { id: { in: [...new Set(productIds)] }, categoryId: { not: null } },
      select: { id: true, category: { select: { id: true, slug: true } } },
    });
    let written = 0;
    for (const product of products) {
      const category = product.category;
      if (!category || !RELATION_RULES[category.slug]) continue;
      const candidates = await this.prisma.product.findMany({
        where: { categoryId: category.id, offers: { some: { fetchedAt: { gte: since } } } },
        select: { id: true },
        orderBy: { updatedAt: 'desc' },
        take: CANDIDATES_PER_CATEGORY,
      });
      const specs = await this.specs([product.id, ...candidates.map((c) => c.id)]);
      const own = specs.get(product.id);
      if (!own) continue;
      for (const candidate of candidates) {
        if (candidate.id === product.id) continue;
        const other = specs.get(candidate.id);
        if (!other) continue;
        const verdict = compareSpecs(category.slug, own, other);
        const [fromProductId, toProductId] =
          product.id < candidate.id ? [product.id, candidate.id] : [candidate.id, product.id];
        const key = { fromProductId_toProductId: { fromProductId, toProductId } };
        const current = await this.prisma.productRelation.findUnique({
          where: key,
          select: { method: true },
        });
        if (current && current.method !== 'ATTRIBUTE_RULES') continue;
        if (!verdict) {
          if (current) await this.prisma.productRelation.delete({ where: key });
          continue;
        }
        const data = {
          type: verdict.type,
          method: 'ATTRIBUTE_RULES' as const,
          confidence: verdict.confidence,
        };
        await this.prisma.productRelation.upsert({
          where: key,
          create: { fromProductId, toProductId, ...data },
          update: data,
        });
        written++;
      }
    }
    return written;
  }

  /** Ficha de cada producto: atributos de su oferta más reciente. */
  private async specs(productIds: string[]): Promise<Map<string, Spec>> {
    const offers = await this.prisma.productOffer.findMany({
      where: { productId: { in: productIds } },
      select: {
        productId: true,
        attributes: { select: { key: true, valueText: true, valueNumber: true } },
      },
      orderBy: { fetchedAt: 'desc' },
      distinct: ['productId'],
    });
    const result = new Map<string, Spec>();
    for (const offer of offers) {
      if (!offer.productId) continue;
      const spec = new Map<string, string | number>();
      for (const attribute of offer.attributes) {
        const value = specValue(
          attribute.key,
          attribute.valueText,
          attribute.valueNumber?.toNumber() ?? null,
        );
        if (value !== undefined) spec.set(attribute.key, value);
      }
      result.set(offer.productId, spec);
    }
    return result;
  }
}
