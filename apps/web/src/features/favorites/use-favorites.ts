import { FavoriteItemSchema, type OfferSummary } from '@asistente-compras/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiFetch, apiJson } from '@/lib/api/client';
import { useSession } from '@/stores/session';

const FavoritesSchema = z.array(FavoriteItemSchema);
export const FAVORITES_KEY = ['favorites'] as const;

/** Favoritos del usuario; sin sesión devuelve `null` y las tarjetas no muestran el botón. */
export function useFavorites() {
  const loggedIn = useSession((state) => state.accessToken !== null);
  const client = useQueryClient();
  const query = useQuery({
    queryKey: FAVORITES_KEY,
    queryFn: () => apiJson('/favorites', FavoritesSchema),
    enabled: loggedIn,
  });
  const mutation = useMutation({
    mutationFn: async ({ offerId, saved }: { offerId: string; saved: boolean }) => {
      await apiFetch(`/favorites/${offerId}`, { method: saved ? 'DELETE' : 'PUT' });
    },
    onSettled: () => client.invalidateQueries({ queryKey: FAVORITES_KEY }),
  });

  if (!loggedIn) return { items: [], favoriteFor: () => undefined, query } as const;
  const savedIds = new Set((query.data ?? []).map((item) => item.offer.id));
  const favoriteFor = (offer: OfferSummary) => {
    const saved = savedIds.has(offer.id);
    return {
      saved,
      pending: mutation.isPending,
      onToggle: () => {
        mutation.mutate({ offerId: offer.id, saved });
      },
    };
  };
  return { items: query.data ?? [], favoriteFor, query } as const;
}
