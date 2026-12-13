import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { type SyntheticEvent } from 'react';
import { useSearchParams } from 'react-router';
import { OfferCard } from '@/components/offer-card';
import { Button } from '@/components/ui/button';
import { Input, Label, Select } from '@/components/ui/input';
import { useFavorites } from '@/features/favorites/use-favorites';
import { errorMessage } from '@/lib/api/client';
import {
  fetchCategories,
  filtersFromParams,
  filtersToParams,
  filtersToQuery,
  searchOffers,
  type CatalogFilters,
} from './catalog-api';

export function CatalogPage() {
  const [params, setParams] = useSearchParams();
  const filters = filtersFromParams(params);
  const query = filtersToQuery(filters);
  const { favoriteFor } = useFavorites();

  const categories = useQuery({
    queryKey: ['categories'],
    queryFn: fetchCategories,
    staleTime: 60 * 60_000,
  });
  const results = useQuery({
    queryKey: ['search', query],
    queryFn: () => (query ? searchOffers(query) : Promise.reject(new Error('Falta el texto'))),
    enabled: query !== null,
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });

  const update = (next: Partial<CatalogFilters>) => {
    setParams(filtersToParams({ ...filters, page: 1, ...next }));
  };

  const onSubmit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (name: string) => {
      const value = data.get(name);
      return typeof value === 'string' ? value.trim() : '';
    };
    const number = (name: string) => {
      const value = Number(text(name));
      return text(name) && Number.isFinite(value) && value > 0 ? value : undefined;
    };
    update({
      q: text('q'),
      cat: text('cat'),
      min: number('min'),
      max: number('max'),
      cond: filtersFromParams(new URLSearchParams({ cond: text('cond') })).cond,
      sort: filtersFromParams(new URLSearchParams({ sort: text('sort') })).sort,
    });
  };

  const failed = results.data?.storeStatuses.filter((status) => status.status !== 'ok') ?? [];

  return (
    <div className="flex flex-col gap-6 lg:flex-row">
      <aside className="lg:w-64 lg:shrink-0">
        <form
          onSubmit={onSubmit}
          className="flex flex-col gap-3"
          aria-label="Filtros"
          key={params.toString()}
        >
          <div className="flex flex-col gap-1">
            <Label htmlFor="q">¿Qué buscas?</Label>
            <Input id="q" name="q" defaultValue={filters.q} placeholder="armario, laptop…" />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="cat">Categoría</Label>
            <Select id="cat" name="cat" defaultValue={filters.cat}>
              <option value="">Todas</option>
              {(categories.data ?? []).map((category) => (
                <option key={category.slug} value={category.slug}>
                  {category.parentSlug ? `— ${category.name}` : category.name}
                </option>
              ))}
            </Select>
          </div>
          <fieldset className="flex gap-2">
            <legend className="mb-1 text-sm font-medium">Presupuesto (S/)</legend>
            <Input
              name="min"
              inputMode="decimal"
              aria-label="Mínimo"
              placeholder="Mín."
              defaultValue={filters.min ?? ''}
            />
            <Input
              name="max"
              inputMode="decimal"
              aria-label="Máximo"
              placeholder="Máx."
              defaultValue={filters.max ?? ''}
            />
          </fieldset>
          <div className="flex flex-col gap-1">
            <Label htmlFor="cond">Condición</Label>
            <Select id="cond" name="cond" defaultValue={filters.cond}>
              <option value="new">Nuevo</option>
              <option value="used">Usado</option>
              <option value="any">Cualquiera</option>
            </Select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="sort">Ordenar por</Label>
            <Select id="sort" name="sort" defaultValue={filters.sort}>
              <option value="relevance">Relevancia</option>
              <option value="price_asc">Precio: menor a mayor</option>
              <option value="price_desc">Precio: mayor a menor</option>
            </Select>
          </div>
          <Button type="submit">Buscar</Button>
        </form>
      </aside>

      <section className="flex min-w-0 flex-1 flex-col gap-4" aria-live="polite">
        <h1 className="text-xl font-semibold">Catálogo</h1>
        {!query && (
          <p className="text-muted-foreground">
            Escribe qué buscas para ver ofertas de las tiendas.
          </p>
        )}
        {results.isFetching && (
          <p className="text-sm text-muted-foreground">Buscando en las tiendas…</p>
        )}
        {results.isError && (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(results.error)}
          </p>
        )}
        {failed.length > 0 && (
          <ul className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
            {failed.map((status) => (
              <li key={status.storeCode}>
                {status.message ?? `${status.storeName}: sin resultados por ahora.`}
              </li>
            ))}
          </ul>
        )}
        {results.data && (
          <>
            <p className="text-sm text-muted-foreground">
              {results.data.total === 0
                ? 'No hay ofertas con esos filtros. Prueba con un presupuesto más amplio o sin categoría.'
                : `${String(results.data.total)} ofertas`}
            </p>
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {results.data.results.map((offer) => (
                <OfferCard key={offer.id} offer={offer} favorite={favoriteFor(offer)} />
              ))}
            </div>
            {(results.data.page > 1 || results.data.hasMore) && (
              <nav aria-label="Paginación" className="flex items-center justify-between">
                <Button
                  variant="outline"
                  disabled={results.data.page <= 1}
                  onClick={() => {
                    setParams(filtersToParams({ ...filters, page: filters.page - 1 }));
                  }}
                >
                  Anterior
                </Button>
                <span className="text-sm">Página {results.data.page}</span>
                <Button
                  variant="outline"
                  disabled={!results.data.hasMore}
                  onClick={() => {
                    setParams(filtersToParams({ ...filters, page: filters.page + 1 }));
                  }}
                >
                  Siguiente
                </Button>
              </nav>
            )}
          </>
        )}
      </section>
    </div>
  );
}
