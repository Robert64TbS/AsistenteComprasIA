import { PRICE_HISTORY_DAYS } from '@asistente-compras/shared';
import { useState, type SyntheticEvent } from 'react';
import { Link, useParams } from 'react-router';
import { OfferCard } from '@/components/offer-card';
import { PriceHistoryChart } from '@/components/price-history-chart';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useFavorites } from '@/features/favorites/use-favorites';
import { errorMessage } from '@/lib/api/client';
import { formatPrice } from '@/lib/format';
import { useSession } from '@/stores/session';
import { alertFor, useAlertMutations, useAlerts, useOffer, usePriceHistory } from './offer-api';

function AlertForm({
  offerId,
  price,
  currency,
}: {
  offerId: string;
  price: number;
  currency: string;
}) {
  const alerts = useAlerts();
  const { save, remove } = useAlertMutations();
  const current = alertFor(alerts.data, offerId);
  const [value, setValue] = useState('');

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    const targetPrice = Number(value.replace(',', '.'));
    if (!Number.isFinite(targetPrice) || targetPrice <= 0) return;
    save.mutate(
      { offerId, targetPrice },
      {
        onSuccess: () => {
          setValue('');
        },
      },
    );
  };

  return (
    <section aria-labelledby="alerta" className="flex flex-col gap-2 rounded-lg border p-4">
      <h2 id="alerta" className="font-medium">
        Alerta de precio
      </h2>
      {current?.active && (
        <p className="text-sm">
          Te avisamos aquí cuando baje a {formatPrice(current.targetPrice, currency)} o menos.{' '}
          <button
            type="button"
            className="underline"
            disabled={remove.isPending}
            onClick={() => {
              remove.mutate(offerId);
            }}
          >
            Quitar alerta
          </button>
        </p>
      )}
      {current && !current.active && (
        <p className="text-sm">
          Tu alerta de {formatPrice(current.targetPrice, currency)} ya se cumplió. Puedes poner
          otra.
        </p>
      )}
      <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-sm">
          Avísame si baja a
          <Input
            inputMode="decimal"
            placeholder={(price * 0.9).toFixed(2)}
            value={value}
            onChange={(event) => {
              setValue(event.target.value);
            }}
            className="w-40"
            aria-describedby="alerta-ayuda"
          />
        </label>
        <Button type="submit" disabled={save.isPending || value.trim() === ''}>
          {current?.active ? 'Cambiar alerta' : 'Crear alerta'}
        </Button>
      </form>
      <p id="alerta-ayuda" className="text-xs text-muted-foreground">
        Hoy cuesta {formatPrice(price, currency)}. El aviso llega a la sección Avisos, no por
        correo.
      </p>
      {save.isError && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(save.error)}
        </p>
      )}
    </section>
  );
}

export function OfferPage() {
  const { id = '' } = useParams();
  const [days, setDays] = useState<number>(90);
  const offer = useOffer(id);
  const history = usePriceHistory(id, days);
  const loggedIn = useSession((state) => state.accessToken !== null);
  const { favoriteFor } = useFavorites();

  if (offer.isPending) return <p className="text-muted-foreground">Cargando…</p>;
  if (offer.isError) {
    return (
      <p role="alert" className="text-destructive">
        {errorMessage(offer.error)}
      </p>
    );
  }

  return (
    <section className="flex max-w-3xl flex-col gap-4">
      <h1 className="text-xl font-semibold">Detalle de la oferta</h1>
      <OfferCard offer={offer.data} favorite={favoriteFor(offer.data)} showDetailLink={false} />

      <section aria-labelledby="historial" className="flex flex-col gap-2 rounded-lg border p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="historial" className="font-medium">
            Historial de precio
          </h2>
          <div role="group" aria-label="Periodo" className="flex gap-1">
            {PRICE_HISTORY_DAYS.map((option) => (
              <Button
                key={option}
                size="sm"
                variant={option === days ? 'secondary' : 'ghost'}
                aria-pressed={option === days}
                onClick={() => {
                  setDays(option);
                }}
              >
                {option === 365 ? '1 año' : `${option} días`}
              </Button>
            ))}
          </div>
        </div>
        {history.isPending && <p className="text-muted-foreground">Cargando…</p>}
        {history.isError && (
          <p role="alert" className="text-destructive">
            {errorMessage(history.error)}
          </p>
        )}
        {history.isSuccess && (
          <>
            {history.data.stats.isLowest && (
              <p className="text-sm font-medium text-primary">
                Es el precio más bajo registrado en este periodo.
              </p>
            )}
            <PriceHistoryChart history={history.data} />
            <p className="text-xs text-muted-foreground">
              Solo se registra cuando la tienda cambia el precio o el stock y nosotros lo vemos.
            </p>
          </>
        )}
      </section>

      {loggedIn ? (
        <AlertForm offerId={id} price={offer.data.price} currency={offer.data.currency} />
      ) : (
        <p className="text-sm">
          <Link to={`/login?next=/ofertas/${id}`} className="underline">
            Inicia sesión
          </Link>{' '}
          para crear una alerta de precio.
        </p>
      )}
    </section>
  );
}
