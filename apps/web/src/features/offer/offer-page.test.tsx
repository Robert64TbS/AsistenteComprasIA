import type { PriceHistory } from '@asistente-compras/shared';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PriceHistoryChart } from '@/components/price-history-chart';
import { useSession } from '@/stores/session';
import { offer } from '@/test/fixtures';
import { renderRoute } from '@/test/render';

const OFFER = offer();
const history: PriceHistory = {
  offerId: OFFER.id,
  currency: 'PEN',
  days: 90,
  points: [
    { at: '2026-10-01T00:00:00.000Z', price: 899.9, originalPrice: null, availability: 'in_stock' },
    { at: '2026-11-15T00:00:00.000Z', price: 799.9, originalPrice: null, availability: 'in_stock' },
  ],
  stats: { current: 799.9, min: 799.9, max: 899.9, isLowest: true },
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('PriceHistoryChart', () => {
  it('resume mínimo, máximo y actual para lectores de pantalla', () => {
    render(<PriceHistoryChart history={history} now={new Date('2026-12-13T00:00:00Z')} />);
    expect(
      screen.getByRole('img', {
        name: 'Precio actual S/ 799.90. Mínimo S/ 799.90 y máximo S/ 899.90 en los últimos 90 días.',
      }),
    ).toBeInTheDocument();
    expect(screen.getByText('Ver los cambios (2)')).toBeInTheDocument();
  });

  it('sin cambios lo dice en vez de inventar una tendencia', () => {
    render(
      <PriceHistoryChart
        history={{ ...history, points: [], stats: { ...history.stats, isLowest: false } }}
      />,
    );
    expect(screen.getByText(/Sin cambios de precio registrados/)).toBeInTheDocument();
  });
});

describe('OfferPage', () => {
  const calls: { url: string; method: string; body: unknown }[] = [];

  beforeEach(() => {
    calls.length = 0;
    useSession.setState({ accessToken: 'token', user: null, ready: true });
    vi.stubGlobal(
      'fetch',
      vi.fn((input: string, init?: RequestInit) => {
        const method = init?.method ?? 'GET';
        const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : null;
        calls.push({ url: input, method, body });
        if (input.includes('/price-history')) return Promise.resolve(json(history));
        if (input.endsWith(`/offers/${OFFER.id}`)) return Promise.resolve(json(OFFER));
        if (input.endsWith(`/alerts/${OFFER.id}`) && method === 'PUT') {
          return Promise.resolve(
            json({
              offer: OFFER,
              targetPrice: 700,
              priceAtSet: OFFER.price,
              active: true,
              triggeredAt: null,
              createdAt: '2026-12-13T00:00:00.000Z',
            }),
          );
        }
        if (input.endsWith('/alerts') || input.endsWith('/favorites')) {
          return Promise.resolve(json([]));
        }
        if (input.endsWith('/notifications'))
          return Promise.resolve(json({ items: [], unread: 0 }));
        return Promise.resolve(json({ message: 'no' }, 404));
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    useSession.setState({ accessToken: null, user: null, ready: false });
  });

  it('muestra el historial, avisa si es el mínimo y crea una alerta', async () => {
    renderRoute(`/ofertas/${OFFER.id}`);
    expect(
      await screen.findByText('Es el precio más bajo registrado en este periodo.'),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '1 año' }));
    await waitFor(() => {
      expect(calls.some((call) => call.url.endsWith('price-history?days=365'))).toBe(true);
    });

    fireEvent.change(screen.getByLabelText('Avísame si baja a'), { target: { value: '700' } });
    fireEvent.click(screen.getByRole('button', { name: 'Crear alerta' }));
    await waitFor(() => {
      expect(calls).toContainEqual({
        url: expect.stringContaining(`/alerts/${OFFER.id}`) as string,
        method: 'PUT',
        body: { targetPrice: 700 },
      });
    });
  });
});
