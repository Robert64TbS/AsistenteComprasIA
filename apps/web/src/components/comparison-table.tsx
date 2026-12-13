import type { Comparison, ComparisonCell } from '@asistente-compras/shared';
import { Badge } from '@/components/ui/badge';
import { formatFetchedAt, formatPrice } from '@/lib/format';
import { cn } from '@/lib/utils';

const MONEY_ROWS = new Set(['price', 'shipping', 'total']);

function cellText(key: string, unit: string | null, cell: ComparisonCell): string {
  if (cell.value === null) return key === 'shipping' ? 'No informado' : '—';
  if (MONEY_ROWS.has(key) && typeof cell.value === 'number') {
    return key === 'shipping' && cell.value === 0 ? 'Gratis' : formatPrice(cell.value);
  }
  if (typeof cell.value === 'boolean') return cell.value ? 'Sí' : 'No';
  return unit && typeof cell.value === 'number'
    ? `${String(cell.value)} ${unit}`
    : String(cell.value);
}

/** Tabla del comparador. Cada celda dice de qué tienda viene y cuándo se leyó (title + sr). */
export function ComparisonTable({ comparison }: { comparison: Comparison }) {
  const reasonsById = new Map(comparison.ranking.map((entry) => [entry.offerId, entry]));
  return (
    <div className="flex flex-col gap-4">
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full min-w-[36rem] text-sm">
          <caption className="sr-only">Comparación de ofertas</caption>
          <thead>
            <tr className="border-b bg-muted/50">
              <th scope="col" className="w-36 p-2 text-left font-medium">
                Dato
              </th>
              {comparison.offers.map((offer) => (
                <th
                  key={offer.id}
                  scope="col"
                  className={cn(
                    'p-2 text-left align-top font-medium',
                    offer.id === comparison.bestOfferId && 'bg-emerald-50',
                  )}
                >
                  <div className="flex flex-col gap-1">
                    {offer.id === comparison.bestOfferId && (
                      <Badge variant="success" className="w-fit">
                        Mejor opción
                      </Badge>
                    )}
                    {offer.isDemo && (
                      <Badge variant="warning" className="w-fit">
                        DEMO
                      </Badge>
                    )}
                    <a
                      href={offer.url}
                      target="_blank"
                      rel="noopener noreferrer nofollow"
                      className="line-clamp-2 underline-offset-2 hover:underline"
                    >
                      {offer.title}
                    </a>
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {comparison.rows.map((row) => (
              <tr
                key={row.key}
                className={cn('border-b last:border-0', row.differs && 'font-medium')}
              >
                <th scope="row" className="p-2 text-left font-normal text-muted-foreground">
                  {row.label}
                  {row.differs && <span className="sr-only"> (cambia entre ofertas)</span>}
                </th>
                {row.cells.map((cell) => (
                  <td
                    key={cell.offerId}
                    className={cn(
                      'p-2',
                      cell.offerId === comparison.bestOfferId && 'bg-emerald-50/60',
                    )}
                    title={`${cell.storeName}, ${formatFetchedAt(cell.fetchedAt)}`}
                  >
                    {cellText(row.key, row.unit, cell)}
                    <span className="sr-only">
                      {' '}
                      ({cell.storeName}, {formatFetchedAt(cell.fetchedAt)})
                    </span>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ol className="flex flex-col gap-2">
        {comparison.ranking.map((entry) => {
          const offer = comparison.offers.find((candidate) => candidate.id === entry.offerId);
          if (!offer) return null;
          return (
            <li key={entry.offerId} className="rounded-md border p-3 text-sm">
              <p className="font-medium">
                {entry.excluded ? 'Descartada' : `${String(entry.position)}.`} {offer.storeName}:{' '}
                {offer.title}
              </p>
              <ul className="mt-1 list-disc pl-5 text-muted-foreground">
                {(reasonsById.get(entry.offerId)?.reasons ?? []).map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            </li>
          );
        })}
      </ol>

      <details className="text-sm text-muted-foreground">
        <summary className="cursor-pointer">Cómo se eligió la mejor opción</summary>
        <ul className="mt-2 list-disc pl-5">
          {comparison.rules.map((rule) => (
            <li key={rule}>{rule}</li>
          ))}
        </ul>
      </details>
    </div>
  );
}
