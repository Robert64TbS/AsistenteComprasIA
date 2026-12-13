import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/infrastructure/prisma/generated/client';
import { CATEGORIES, STORES } from './seed-data';

async function main(): Promise<void> {
  const connectionString = process.env['DATABASE_URL'];
  if (!connectionString) throw new Error('DATABASE_URL es obligatoria para el seed');
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

  try {
    for (const store of STORES) {
      await prisma.store.upsert({
        where: { code: store.code },
        create: { ...store, country: 'PE', currency: 'PEN' },
        // No se pisa integrationStatus: un admin pudo haberlo cambiado (DISABLED, DEGRADED).
        update: { name: store.name, websiteUrl: store.websiteUrl, notes: store.notes },
      });
    }

    // Padres antes que hijas: CATEGORIES está ordenado así.
    for (const category of CATEGORIES) {
      const parentSlug = category.slug.includes('/')
        ? category.slug.slice(0, category.slug.lastIndexOf('/'))
        : null;
      const parent = parentSlug
        ? await prisma.category.findUniqueOrThrow({ where: { slug: parentSlug } })
        : null;
      await prisma.category.upsert({
        where: { slug: category.slug },
        create: { slug: category.slug, name: category.name, parentId: parent?.id ?? null },
        update: { name: category.name, parentId: parent?.id ?? null },
      });
    }

    console.log(`Seed listo: ${STORES.length} tiendas, ${CATEGORIES.length} categorías`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
