import type { OfferSummary } from '@asistente-compras/shared';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { AVAILABILITY_LABEL, formatFetchedAt, formatPrice } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useCompare } from '@/stores/compare';

interface OfferCardProps {
  offer: OfferSummary;
  /** Nota del asistente o del comparador para esta oferta. */
  note?: string | undefined;
  highlighted?: boolean;
  favorite?: { saved: boolean; onToggle: () => void; pending?: boolean } | undefined;
  /** Enlace al detalle con historial y alerta (se oculta en el propio detalle). */
  showDetailLink?: boolean;
}

/** Tarjeta de oferta: todo lo que muestra viene de la tienda, con su fecha. */
export function OfferCard({
  offer,
  note,
  highlighted = false,
  favorite,
  showDetailLink = true,
}: OfferCardProps) {
  const inCompare = useCompare((state) => state.ids.includes(offer.id));
  const compareFull = useCompare((state) => state.ids.length >= 4);
  const toggleCompare = useCompare((state) => state.toggle);
  const shipping =
    offer.freeShipping === true
      ? 'Envío gratis'
      : offer.shippingCost !== null
        ? `Envío ${formatPrice(offer.shippingCost, offer.currency)}`
        : 'Envío no informado';

  return (
    <article
      className={cn(
        'flex flex-col gap-3 rounded-lg border bg-card p-4 text-card-foreground',
        highlighted && 'border-primary ring-1 ring-primary',
      )}
      aria-label={offer.title}
    >
      <div className="flex items-start gap-3">
        {offer.imageUrl ? (
          <img
            src={offer.imageUrl}
            alt=""
            loading="lazy"
            className="size-20 shrink-0 rounded-md bg-muted object-contain"
          />
        ) : (
          <div className="size-20 shrink-0 rounded-md bg-muted" aria-hidden />
        )}
        <div className="min-w-0 flex-1">
          <div className="mb-1 flex flex-wrap gap-1">
            {offer.isDemo && (
              <Badge variant="warning" title="Datos de ejemplo, no son de una tienda real">
                DEMO
              </Badge>
            )}
            <Badge variant="secondary">{offer.storeName}</Badge>
          </div>
          <h3 className="line-clamp-2 text-sm font-medium">{offer.title}</h3>
        </div>
      </div>

      <div className="flex items-baseline gap-2">
        <span className="text-lg font-semibold">{formatPrice(offer.price, offer.currency)}</span>
        {offer.originalPrice !== null && offer.originalPrice > offer.price && (
          <span className="text-sm text-muted-foreground line-through">
            {formatPrice(offer.originalPrice, offer.currency)}
          </span>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        {AVAILABILITY_LABEL[offer.availability]} · {shipping} ·{' '}
        <time dateTime={offer.fetchedAt}>{formatFetchedAt(offer.fetchedAt)}</time>
      </p>
      {note && <p className="rounded-md bg-muted px-2 py-1 text-xs">{note}</p>}

      <div className="mt-auto flex flex-wrap gap-2">
        <Button asChild size="sm">
          <a href={offer.url} target="_blank" rel="noopener noreferrer nofollow">
            Ver en {offer.storeName}
          </a>
        </Button>
        <Button
          size="sm"
          variant={inCompare ? 'secondary' : 'outline'}
          aria-pressed={inCompare}
          disabled={!inCompare && compareFull}
          title={!inCompare && compareFull ? 'Puedes comparar hasta 4 ofertas' : undefined}
          onClick={() => {
            toggleCompare(offer.id);
          }}
        >
          {inCompare ? 'En comparación' : 'Comparar'}
        </Button>
        {showDetailLink && (
          <Button asChild size="sm" variant="ghost">
            <Link to={`/ofertas/${offer.id}`}>Historial y alerta</Link>
          </Button>
        )}
        {favorite && (
          <Button
            size="sm"
            variant="ghost"
            aria-pressed={favorite.saved}
            disabled={favorite.pending}
            onClick={favorite.onToggle}
          >
            {favorite.saved ? '★ Guardado' : '☆ Guardar'}
          </Button>
        )}
      </div>
    </article>
  );
}
