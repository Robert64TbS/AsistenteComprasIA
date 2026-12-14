import { NotificationListSchema } from '@asistente-compras/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch, apiJson } from '@/lib/api/client';
import { useSession } from '@/stores/session';

export const NOTIFICATIONS_KEY = ['notifications'] as const;

/** Avisos del usuario. Se revisan cada minuto mientras la pestaña está abierta. */
export function useNotifications() {
  const loggedIn = useSession((state) => state.accessToken !== null);
  return useQuery({
    queryKey: NOTIFICATIONS_KEY,
    queryFn: () => apiJson('/notifications', NotificationListSchema),
    enabled: loggedIn,
    refetchInterval: 60_000,
  });
}

export function useMarkAllRead() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      await apiFetch('/notifications/read', { method: 'POST' });
    },
    onSettled: () => client.invalidateQueries({ queryKey: NOTIFICATIONS_KEY }),
  });
}
