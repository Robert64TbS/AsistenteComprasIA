import { RecommendationSchema, type OfferSummary } from '@asistente-compras/shared';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { OfferCard } from '@/components/offer-card';
import { apiJson } from '@/lib/api/client';

interface Props {
  /** Se recalcula cuando cambian los favoritos. */
  favoriteIds: string[];
  favoriteFor: (
    offer: OfferSummary,
  ) => { saved: boolean; onToggle: () => void; pending?: boolean } | undefined;
}

/** "Te puede interesar": se arma en el servidor a partir de los favoritos, sin IA. */
export function Recommendations({ favoriteIds, favoriteFor }: Props) {
  const query = useQuery({
    queryKey: ['recommendations', [...favoriteIds].sort().join(',')],
    queryFn: () => apiJson('/recommendations', z.array(RecommendationSchema)),
    enabled: favoriteIds.length > 0,
  });
  if (!query.data?.length) return null;
  return (
    <section aria-labelledby="recomendaciones" className="flex flex-col gap-3">
      <h2 id="recomendaciones" className="text-lg font-semibold">
        Te puede interesar
      </h2>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {query.data.map((item) => (
          <OfferCard
            key={item.offer.id}
            offer={item.offer}
            note={item.reason}
            favorite={favoriteFor(item.offer)}
          />
        ))}
      </div>
    </section>
  );
}
