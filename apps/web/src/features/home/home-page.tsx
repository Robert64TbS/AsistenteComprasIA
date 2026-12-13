import { Button } from '@/components/ui/button';

export function HomePage() {
  return (
    <section className="mx-auto flex max-w-2xl flex-col items-center gap-6 py-12 text-center">
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
        Encuentra y compara productos de tiendas peruanas
      </h1>
      <p className="text-muted-foreground">
        Cuéntale al asistente qué necesitas o busca directo en el catálogo. Los precios y enlaces
        salen siempre de las tiendas, nunca los inventa la IA.
      </p>
      <Button disabled>Próximamente</Button>
    </section>
  );
}
