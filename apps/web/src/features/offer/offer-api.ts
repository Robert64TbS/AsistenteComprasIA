import {
  OfferSummarySchema,
  PriceAlertSchema,
  PriceHistorySchema,
  type PriceAlert,
} from '@asistente-compras/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiFetch, apiJson } from '@/lib/api/client';
import { useSession } from '@/stores/session';

export const ALERTS_KEY = ['alerts'] as const;

export function useOffer(id: string) {
  return useQuery({
    queryKey: ['offer', id],
    queryFn: () => apiJson(`/offers/${id}`, OfferSummarySchema),
  });
}

export function usePriceHistory(id: string, days: number) {
  return useQuery({
    queryKey: ['price-history', id, days],
    queryFn: () => apiJson(`/offers/${id}/price-history?days=${days}`, PriceHistorySchema),
  });
}

export function useAlerts() {
  const loggedIn = useSession((state) => state.accessToken !== null);
  return useQuery({
    queryKey: ALERTS_KEY,
    queryFn: () => apiJson('/alerts', z.array(PriceAlertSchema)),
    enabled: loggedIn,
  });
}

export function useAlertMutations() {
  const client = useQueryClient();
  const onSettled = () => client.invalidateQueries({ queryKey: ALERTS_KEY });
  const save = useMutation({
    mutationFn: ({ offerId, targetPrice }: { offerId: string; targetPrice: number }) =>
      apiJson(`/alerts/${offerId}`, PriceAlertSchema, { method: 'PUT', json: { targetPrice } }),
    onSettled,
  });
  const remove = useMutation({
    mutationFn: async (offerId: string) => {
      await apiFetch(`/alerts/${offerId}`, { method: 'DELETE' });
    },
    onSettled,
  });
  return { save, remove };
}

export function alertFor(alerts: PriceAlert[] | undefined, offerId: string) {
  return alerts?.find((alert) => alert.offer.id === offerId);
}
