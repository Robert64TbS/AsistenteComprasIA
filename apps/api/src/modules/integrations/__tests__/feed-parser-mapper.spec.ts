import type { FeedStoreConfig } from '../../../config/env.schema';
import { detectDelimiter, parseDelimited } from '../connectors/feed/delimited-parser';
import { mapFeedRow, parseFeedPrice } from '../connectors/feed/feed-mapper';
import { toTsQuery } from '../connectors/feed/feed-store.provider';

const FEED: FeedStoreConfig = {
  code: 'tienda_feed',
  name: 'Tienda Feed',
  websiteUrl: 'https://tienda.example',
  url: 'https://tienda.example/feed.tsv',
  currency: 'PEN',
  refreshMinutes: 360,
  categoryMap: { Armarios: 'muebles/armarios' },
};
const NOW = new Date('2026-12-13T12:00:00.000Z');

describe('parseDelimited', () => {
  it('lee TSV con BOM, encabezados en cualquier caso y líneas vacías', () => {
    const table = parseDelimited('﻿ID\tTitle\n\nA1\tArmario\r\nA2\tCómoda\n');
    expect(table.headers).toEqual(['id', 'title']);
    expect(table.rows.map((row) => row.values)).toEqual([
      { id: 'A1', title: 'Armario' },
      { id: 'A2', title: 'Cómoda' },
    ]);
  });

  it('respeta comillas con separadores, saltos de línea y comillas dobladas', () => {
    const table = parseDelimited(
      'id,title,description\n1,"Mesa, 4 sillas","Dice ""hola""\ny más"\n2,Silla,\n',
    );
    expect(table.rows[0]?.values).toEqual({
      id: '1',
      title: 'Mesa, 4 sillas',
      description: 'Dice "hola"\ny más',
    });
    expect(table.rows[1]?.line).toBe(4);
  });

  it('detecta el separador', () => {
    expect(detectDelimiter('id\ttitle\tprice')).toBe('\t');
    expect(detectDelimiter('id;title;price')).toBe(';');
    expect(detectDelimiter('id,title')).toBe(',');
  });
});

describe('parseFeedPrice', () => {
  it.each([
    ['799.90 PEN', 799.9, 'PEN'],
    ['PEN 1,299.90', 1299.9, 'PEN'],
    ['1.299,90', 1299.9, null],
    ['S/ 2.500', 2500, null],
    ['45 USD', 45, 'USD'],
  ])('%s', (input, amount, currency) => {
    expect(parseFeedPrice(input)).toEqual({ amount, currency });
  });

  it('sin número devuelve null', () => {
    expect(parseFeedPrice('consultar')).toBeNull();
  });
});

describe('mapFeedRow', () => {
  const base = {
    id: 'SKU-1',
    title: 'Armario 2 puertas',
    link: 'https://tienda.example/p/sku-1',
    price: '899.00 PEN',
    sale_price: '799.00 PEN',
    availability: 'in stock',
    brand: 'Maderas',
    gtin: '7751234567893',
    mpn: 'AR-200',
    product_type: 'Muebles > Dormitorio > Armarios',
    shipping: 'PE:::15.00 PEN',
    color: 'Blanco',
    attr_width_cm: '120',
    attr_material: 'Melamina',
  };

  it('mapea las columnas de Google Merchant', () => {
    const result = mapFeedRow(base, FEED, NOW);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.offer).toMatchObject({
      storeCode: 'tienda_feed',
      externalId: 'SKU-1',
      price: 799,
      originalPrice: 899,
      availability: 'in_stock',
      condition: 'new',
      gtin: '7751234567893',
      model: 'AR-200',
      shippingCost: 15,
      freeShipping: false,
      categorySlug: 'muebles/armarios',
      fetchedAt: NOW.toISOString(),
    });
    expect(result.offer.attributes).toEqual(
      expect.arrayContaining([
        { key: 'color', label: 'color', valueText: 'Blanco', valueNumber: null, unit: null },
        { key: 'width_cm', label: 'width_cm', valueText: null, valueNumber: 120, unit: 'cm' },
        {
          key: 'material',
          label: 'material',
          valueText: 'Melamina',
          valueNumber: null,
          unit: null,
        },
      ]),
    );
  });

  it('usa el envío por defecto de la tienda si el feed no lo trae', () => {
    const result = mapFeedRow({ ...base, shipping: '' }, { ...FEED, defaultShippingCost: 0 }, NOW);
    expect(result.ok && result.offer.freeShipping).toBe(true);
  });

  it('descarta filas sin precio, con enlace que no es http o sin id', () => {
    expect(mapFeedRow({ ...base, price: 'consultar' }, FEED, NOW)).toEqual({
      ok: false,
      reason: 'precio inválido',
    });
    expect(mapFeedRow({ ...base, link: 'javascript:alert(1)' }, FEED, NOW)).toMatchObject({
      ok: false,
      reason: expect.stringContaining('url') as unknown,
    });
    expect(mapFeedRow({ ...base, id: '' }, FEED, NOW)).toEqual({ ok: false, reason: 'sin id' });
  });

  it('un precio de oferta mayor que el normal se ignora', () => {
    const result = mapFeedRow({ ...base, sale_price: '999 PEN' }, FEED, NOW);
    expect(result.ok && [result.offer.price, result.offer.originalPrice]).toEqual([899, null]);
  });
});

describe('toTsQuery', () => {
  it('pliega tildes, quita palabras vacías y usa prefijos', () => {
    expect(toTsQuery('Lámpara de escritorio')).toBe('lampara:* | escritorio:*');
    expect(toTsQuery('de la')).toBeNull();
    expect(toTsQuery("x'); DROP TABLE")).toBe('drop:* | table:*');
  });
});
