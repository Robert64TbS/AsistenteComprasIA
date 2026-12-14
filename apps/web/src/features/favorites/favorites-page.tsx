import { Link } from 'react-router';
import { OfferCard } from '@/components/offer-card';
import { Button } from '@/components/ui/button';
import { errorMessage } from '@/lib/api/client';
import { formatPrice } from '@/lib/format';
import { useSession } from '@/stores/session';
import { Recommendations } from './recommendations';
import { useFavorites } from './use-favorites';

export function FavoritesPage() {
  const loggedIn = useSession((state) => state.accessToken !== null);
  const { items, favoriteFor, query } = useFavorites();

  if (!loggedIn) {
    return (
      <section className="flex flex-col items-start gap-3">
        <h1 className="text-xl font-semibold">Favoritos</h1>
        <p className="text-muted-foreground">Inicia sesión para guardar ofertas y ver si bajan.</p>
        <Button asChild>
          <Link to="/login?next=/favoritos">Iniciar sesión</Link>
        </Button>
      </section>
    );
  }

  return (
    <section className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">Favoritos</h1>
      {query.isPending && <p className="text-muted-foreground">Cargando…</p>}
      {query.isError && (
        <p role="alert" className="text-destructive">
          {errorMessage(query.error)}
        </p>
      )}
      {query.isSuccess && items.length === 0 && (
        <p className="text-muted-foreground">Todavía no guardaste ofertas.</p>
      )}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {items.map((item) => (
          <OfferCard
            key={item.offer.id}
            offer={item.offer}
            favorite={favoriteFor(item.offer)}
            note={
              item.priceDiff === 0
                ? `Mismo precio que cuando la guardaste (${formatPrice(item.priceAtSave)}).`
                : item.priceDiff < 0
                  ? `Bajó ${formatPrice(-item.priceDiff)} desde que la guardaste.`
                  : `Subió ${formatPrice(item.priceDiff)} desde que la guardaste.`
            }
          />
        ))}
      </div>
      <Recommendations favoriteIds={items.map((item) => item.offer.id)} favoriteFor={favoriteFor} />
    </section>
  );
}
