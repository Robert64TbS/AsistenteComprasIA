import { useState, type SyntheticEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export function HomePage() {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');

  const onSubmit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    const q = query.trim();
    void navigate(q ? `/catalogo?${new URLSearchParams({ q }).toString()}` : '/catalogo');
  };

  return (
    <section className="mx-auto flex max-w-2xl flex-col items-center gap-6 py-12 text-center">
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
        Encuentra y compara productos de tiendas peruanas
      </h1>
      <p className="text-muted-foreground">
        Cuéntale al asistente qué necesitas o busca directo en el catálogo. Los precios y enlaces
        salen siempre de las tiendas, nunca los inventa la IA.
      </p>
      <form onSubmit={onSubmit} className="flex w-full gap-2" role="search">
        <label htmlFor="busqueda" className="sr-only">
          Buscar productos
        </label>
        <Input
          id="busqueda"
          type="search"
          placeholder="Ej.: refrigeradora no frost"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
          }}
        />
        <Button type="submit">Buscar</Button>
      </form>
      <Button asChild variant="outline">
        <Link to="/chat">Hablar con el asistente</Link>
      </Button>
    </section>
  );
}
