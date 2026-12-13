import type { IntegrationStatus } from '../src/infrastructure/prisma/generated/client';

/**
 * Datos base: tiendas (INTEGRATIONS.md) y taxonomía interna. Idempotente: se puede correr
 * varias veces. Los estados de integración son los iniciales; Product Search además comprueba
 * en tiempo de ejecución si cada conector tiene credenciales.
 */
export const STORES: {
  code: string;
  name: string;
  websiteUrl: string;
  integrationStatus: IntegrationStatus;
  notes: string;
}[] = [
  {
    code: 'demo_pe',
    name: 'Tienda DEMO',
    websiteUrl: 'https://demo.invalid',
    integrationStatus: 'DEMO',
    notes:
      'Fixtures marcados como DEMO para desarrollo y presentaciones (D2). Apagada en producción.',
  },
  {
    code: 'mercadolibre_pe',
    name: 'Mercado Libre Perú',
    websiteUrl: 'https://www.mercadolibre.com.pe',
    integrationStatus: 'ACTIVE',
    notes:
      'API oficial: catálogo (/products/search) con token de app. Búsqueda pública detrás de ML_PUBLIC_SEARCH_ENABLED. Sin credenciales el conector responde "no configurado".',
  },
  {
    code: 'falabella_pe',
    name: 'Falabella Perú',
    websiteUrl: 'https://www.falabella.com.pe',
    integrationStatus: 'UNAVAILABLE',
    notes: 'Solo API de vendedores. Hace falta un acuerdo o feed autorizado (INTEGRATIONS.md §3).',
  },
  {
    code: 'sodimac_pe',
    name: 'Sodimac Perú',
    websiteUrl: 'https://www.sodimac.com.pe',
    integrationStatus: 'UNAVAILABLE',
    notes: 'Sin API pública de catálogo (INTEGRATIONS.md §4).',
  },
];

/** Árbol de categorías internas. `slug` es la ruta completa; el padre se deduce de ella. */
export const CATEGORIES: { slug: string; name: string }[] = [
  { slug: 'muebles', name: 'Muebles' },
  { slug: 'muebles/armarios', name: 'Armarios y roperos' },
  { slug: 'muebles/escritorios', name: 'Escritorios' },
  { slug: 'muebles/sillas', name: 'Sillas' },
  { slug: 'tecnologia', name: 'Tecnología' },
  { slug: 'tecnologia/laptops', name: 'Laptops' },
  { slug: 'tecnologia/celulares', name: 'Celulares' },
  { slug: 'tecnologia/televisores', name: 'Televisores' },
  { slug: 'electrohogar', name: 'Electrohogar' },
  { slug: 'electrohogar/refrigeradoras', name: 'Refrigeradoras' },
  { slug: 'electrohogar/lavadoras', name: 'Lavadoras' },
  { slug: 'otros', name: 'Otros' },
];
