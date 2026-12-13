import { ComparisonSchema, MIN_COMPARE_OFFERS } from '@asistente-compras/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { ComparisonTable } from '@/components/comparison-table';
import { Button } from '@/components/ui/button';
import { apiJson, errorMessage } from '@/lib/api/client';
import { useCompare } from '@/stores/compare';

export function ComparePage() {
  const ids = useCompare((state) => state.ids);
  const remove = useCompare((state) => state.remove);
  const clear = useCompare((state) => state.clear);
  const [priority, setPriority] = useState<'total' | 'match'>('total');
  const [budgetMax, setBudgetMax] = useState('');
  const max = Number(budgetMax);
  const preferences = {
    priority,
    attributes: [],
    ...(budgetMax && Number.isFinite(max) && max > 0 ? { budget: { max, currency: 'PEN' } } : {}),
  };

  const comparison = useQuery({
    queryKey: ['compare', ids, preferences],
    queryFn: () =>
      apiJson('/compare', ComparisonSchema, {
        method: 'POST',
        json: { offerIds: ids, preferences },
      }),
    enabled: ids.length >= MIN_COMPARE_OFFERS,
  });

  if (ids.length < MIN_COMPARE_OFFERS) {
    return (
      <section className="flex flex-col items-start gap-3">
        <h1 className="text-xl font-semibold">Comparador</h1>
        <p className="text-muted-foreground">
          Elige de 2 a 4 ofertas con el botón “Comparar” en el catálogo o en el chat.
          {ids.length === 1 && ' Ya tienes una; falta al menos otra.'}
        </p>
        <Button asChild variant="outline">
          <Link to="/catalogo">Ir al catálogo</Link>
        </Button>
      </section>
    );
  }

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-xl font-semibold">Comparador</h1>
        <div className="flex flex-wrap items-end gap-3 text-sm">
          <fieldset className="flex gap-3">
            <legend className="sr-only">Qué priorizar</legend>
            <label className="flex items-center gap-1">
              <input
                type="radio"
                name="priority"
                checked={priority === 'total'}
                onChange={() => {
                  setPriority('total');
                }}
              />
              Menor precio total
            </label>
            <label className="flex items-center gap-1">
              <input
                type="radio"
                name="priority"
                checked={priority === 'match'}
                onChange={() => {
                  setPriority('match');
                }}
              />
              Lo que más cumple
            </label>
          </fieldset>
          <label className="flex items-center gap-2">
            Presupuesto S/
            <input
              className="h-8 w-24 rounded-md border px-2"
              inputMode="decimal"
              value={budgetMax}
              onChange={(event) => {
                setBudgetMax(event.target.value);
              }}
            />
          </label>
          <Button variant="outline" size="sm" onClick={clear}>
            Vaciar
          </Button>
        </div>
      </div>

      {comparison.isPending && <p className="text-muted-foreground">Comparando…</p>}
      {comparison.isError && (
        <div role="alert" className="flex flex-col items-start gap-2 text-sm text-destructive">
          <p>{errorMessage(comparison.error)}</p>
          <p className="text-muted-foreground">
            Si una oferta ya no existe, quítala de la lista y vuelve a comparar.
          </p>
        </div>
      )}
      {comparison.data && (
        <>
          <ComparisonTable comparison={comparison.data} />
          <ul className="flex flex-wrap gap-2">
            {comparison.data.offers.map((offer) => (
              <li key={offer.id}>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    remove(offer.id);
                  }}
                >
                  Quitar {offer.storeName}: {offer.title.slice(0, 30)}
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
