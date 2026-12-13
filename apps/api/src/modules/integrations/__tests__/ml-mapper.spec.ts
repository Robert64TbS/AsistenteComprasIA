import { NormalizedOfferSchema } from '@asistente-compras/shared';
import {
  itemUrl,
  mapAttributes,
  mapDomain,
  pickGtin,
  toNormalizedOffer,
} from '../connectors/mercadolibre/ml-mapper';
import {
  MlCatalogItemSchema,
  MlCatalogProductSchema,
  MlItemSchema,
} from '../connectors/mercadolibre/ml.schemas';
import catalogSearch from './fixtures/mercadolibre/catalog-search.json';
import multiget from './fixtures/mercadolibre/items-multiget.json';
import productItems from './fixtures/mercadolibre/product-items-MPE20001.json';
import siteSearch from './fixtures/mercadolibre/site-search.json';

const fetchedAt = new Date('2026-12-13T12:00:00Z');
const product = MlCatalogProductSchema.parse(catalogSearch.results[0]);
const catalogItem = MlCatalogItemSchema.parse(productItems.results[0]);
const item = MlItemSchema.parse(multiget[0]?.body);

describe('mapper de Mercado Libre (fixtures sintéticos)', () => {
  it('arma una oferta válida con datos del catálogo, la oferta y el ítem', () => {
    const offer = toNormalizedOffer({ product, catalogItem, item, fetchedAt });
    expect(NormalizedOfferSchema.safeParse(offer).success).toBe(true);
    expect(offer).toMatchObject({
      storeCode: 'mercadolibre_pe',
      externalId: 'MPE600000001',
      externalProductId: 'MPE20001',
      gtin: '8806095071233',
      brand: 'Samsung',
      model: 'RT38CG6420S9',
      price: 2499,
      originalPrice: 2899,
      currency: 'PEN',
      availability: 'in_stock',
      availableQuantity: 12,
      condition: 'new',
      shippingCost: 0,
      freeShipping: true,
      categorySlug: 'electrohogar/refrigeradoras',
      url: 'https://articulo.mercadolibre.com.pe/MPE-600000001-refrigeradora-samsung-_JM',
      imageUrl: 'https://http2.mlstatic.com/D_NQ_NP_123-O.webp',
    });
  });

  it('normaliza atributos y unidades; el catálogo manda sobre el ítem', () => {
    const attributes = mapAttributes(product.attributes, item.attributes);
    const byKey = Object.fromEntries(attributes.map((a) => [a.key, a]));
    expect(byKey.capacity_l).toMatchObject({ valueNumber: 382, unit: 'L' });
    expect(byKey.no_frost).toMatchObject({ valueText: 'si' });
    expect(byKey.width_cm).toMatchObject({ valueNumber: 59.5, unit: 'cm' });
    expect(byKey.height_cm).toMatchObject({ valueNumber: 173, unit: 'cm' });
    expect(byKey.color).toMatchObject({ valueText: 'inox' });
    expect(byKey.warranty_type).toMatchObject({ valueText: 'Garantía de fábrica' });
    expect(byKey.brand).toBeUndefined();
    expect(byKey.gtin).toBeUndefined();
  });

  it('convierte unidades escritas en el texto cuando no hay value_struct', () => {
    const attributes = mapAttributes([
      { id: 'RAM', name: 'Memoria RAM', value_name: '16 GB' },
      { id: 'INTERNAL_MEMORY', name: 'Memoria interna', value_name: '1 TB' },
      { id: 'DISPLAY_SIZE', name: 'Tamaño de la pantalla', value_name: '55 "' },
      { id: 'DOORS_NUMBER', name: 'Puertas', value_name: '2,5' },
      { id: 'WIDTH', name: 'Ancho', value_name: '30 pies' },
    ]);
    const byKey = Object.fromEntries(attributes.map((a) => [a.key, a.valueNumber]));
    expect(byKey).toEqual({ ram_gb: 16, storage_gb: 1024, screen_in: 55 });
  });

  it('enlace: solo mercadolibre.com.pe; si no, el enlace estándar del ítem', () => {
    expect(itemUrl('MPE600000002', 'https://otro-sitio.example/x')).toBe(
      'https://articulo.mercadolibre.com.pe/MPE-600000002',
    );
    expect(itemUrl('MPE1', 'http://articulo.mercadolibre.com.pe/MPE-1-x')).toBe(
      'https://articulo.mercadolibre.com.pe/MPE-1-x',
    );
    expect(itemUrl('MPE1', 'https://mercadolibre.com.pe.evil.example/x')).toBe(
      'https://articulo.mercadolibre.com.pe/MPE-1',
    );
  });

  it('GTIN: toma el primero válido de una lista', () => {
    expect(pickGtin('abc, 7501234567890 ,0012345678905')).toBe('7501234567890');
    expect(pickGtin('123')).toBeNull();
    expect(pickGtin(null)).toBeNull();
  });

  it('dominios conocidos van a categorías internas y los demás quedan sin categoría', () => {
    expect(mapDomain('MPE-WARDROBES')).toBe('muebles/armarios');
    expect(mapDomain('MPE-NOTEBOOKS')).toBe('tecnologia/laptops');
    expect(mapDomain('MPE-SOFAS')).toBeNull();
    expect(mapDomain(null)).toBeNull();
  });

  it('búsqueda pública: mapea el ítem y descarta el que no tiene precio', () => {
    const [ropero, sinPrecio] = siteSearch.results.map((r) => MlItemSchema.parse(r));
    const offer = toNormalizedOffer({ item: ropero, fetchedAt });
    expect(NormalizedOfferSchema.safeParse(offer).success).toBe(true);
    expect(offer).toMatchObject({
      categorySlug: 'muebles/armarios',
      availability: 'in_stock',
      freeShipping: false,
      shippingCost: null,
      imageUrl: 'https://http2.mlstatic.com/D_789-I.jpg',
    });
    expect(offer?.attributes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: 'width_cm', valueNumber: 120 }),
        expect.objectContaining({ key: 'material', valueText: 'melamina' }),
        expect.objectContaining({ key: 'door_count', valueNumber: 3 }),
      ]),
    );
    expect(toNormalizedOffer({ item: sinPrecio, fetchedAt })).toBeNull();
  });

  it('disponibilidad según stock y estado', () => {
    const base = MlItemSchema.parse(multiget[1]?.body);
    expect(toNormalizedOffer({ item: base, fetchedAt })?.availability).toBe('low_stock');
    expect(
      toNormalizedOffer({ item: { ...base, available_quantity: 0 }, fetchedAt })?.availability,
    ).toBe('out_of_stock');
    expect(
      toNormalizedOffer({ item: { ...base, status: 'paused' }, fetchedAt })?.availability,
    ).toBe('out_of_stock');
    expect(
      toNormalizedOffer({ item: { ...base, condition: 'not_specified' }, fetchedAt })?.condition,
    ).toBe('unknown');
  });
});
