import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { useAlertMutations, useAlerts } from '@/features/offer/offer-api';
import { errorMessage } from '@/lib/api/client';
import { formatFetchedAt, formatPrice } from '@/lib/format';
import { useSession } from '@/stores/session';
import { useMarkAllRead, useNotifications } from './notifications-api';

export function NotificationsPage() {
  const loggedIn = useSession((state) => state.accessToken !== null);
  const notifications = useNotifications();
  const markAll = useMarkAllRead();
  const alerts = useAlerts();
  const { remove } = useAlertMutations();

  if (!loggedIn) {
    return (
      <section className="flex flex-col items-start gap-3">
        <h1 className="text-xl font-semibold">Avisos</h1>
        <p className="text-muted-foreground">Inicia sesión para crear alertas de precio.</p>
        <Button asChild>
          <Link to="/login?next=/avisos">Iniciar sesión</Link>
        </Button>
      </section>
    );
  }

  const unread = notifications.data?.unread ?? 0;
  return (
    <section className="flex max-w-3xl flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">Avisos</h1>
        {unread > 0 && (
          <Button
            size="sm"
            variant="outline"
            disabled={markAll.isPending}
            onClick={() => {
              markAll.mutate();
            }}
          >
            Marcar todo como leído
          </Button>
        )}
      </div>
      {notifications.isError && (
        <p role="alert" className="text-destructive">
          {errorMessage(notifications.error)}
        </p>
      )}
      {notifications.isSuccess && notifications.data.items.length === 0 && (
        <p className="text-muted-foreground">
          Aún no hay avisos. Crea una alerta desde el detalle de una oferta.
        </p>
      )}
      <ul className="flex flex-col gap-2">
        {notifications.data?.items.map((item) => (
          <li key={item.id} className="rounded-lg border p-3">
            <p className="font-medium">
              {!item.read && <span className="sr-only">Nuevo: </span>}
              {!item.read && (
                <span aria-hidden className="mr-2 inline-block size-2 rounded-full bg-primary" />
              )}
              {item.title}
            </p>
            <p className="text-sm">{item.body}</p>
            <p className="text-xs text-muted-foreground">
              <time dateTime={item.createdAt}>{formatFetchedAt(item.createdAt)}</time>
              {item.offerId && (
                <>
                  {' · '}
                  <Link to={`/ofertas/${item.offerId}`} className="underline">
                    Ver oferta
                  </Link>
                </>
              )}
            </p>
          </li>
        ))}
      </ul>

      <section aria-labelledby="mis-alertas" className="flex flex-col gap-2">
        <h2 id="mis-alertas" className="font-medium">
          Mis alertas
        </h2>
        {alerts.isSuccess && alerts.data.length === 0 && (
          <p className="text-sm text-muted-foreground">No tienes alertas.</p>
        )}
        <ul className="flex flex-col gap-2">
          {alerts.data?.map((alert) => (
            <li
              key={alert.offer.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm"
            >
              <span className="min-w-0 flex-1">
                <Link to={`/ofertas/${alert.offer.id}`} className="font-medium underline">
                  {alert.offer.title}
                </Link>
                <br />
                {alert.active
                  ? `Avisar si baja a ${formatPrice(alert.targetPrice, alert.offer.currency)} (hoy ${formatPrice(alert.offer.price, alert.offer.currency)})`
                  : `Cumplida: llegó a ${formatPrice(alert.targetPrice, alert.offer.currency)} o menos`}
              </span>
              <Button
                size="sm"
                variant="ghost"
                disabled={remove.isPending}
                onClick={() => {
                  remove.mutate(alert.offer.id);
                }}
              >
                Quitar
              </Button>
            </li>
          ))}
        </ul>
      </section>
    </section>
  );
}
