import { fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSession } from '@/stores/session';
import { offer } from '@/test/fixtures';
import { renderRoute } from '@/test/render';

const CONVERSATION_ID = '33333333-3333-4333-8333-333333333333';
const NOW = '2026-12-13T15:00:00.000Z';

const summary = {
  id: CONVERSATION_ID,
  title: 'Armario',
  status: 'active',
  criteria: {
    text: 'armario',
    budget: { max: 800 },
    attributes: [{ key: 'width_cm', op: 'lte', value: 120 }],
  },
  createdAt: NOW,
  updatedAt: NOW,
};

const detail = {
  ...summary,
  messages: [
    {
      id: '44444444-4444-4444-8444-444444444444',
      role: 'user',
      content: 'Busco un armario',
      turn: null,
      createdAt: NOW,
    },
    {
      id: '55555555-5555-4555-8555-555555555555',
      role: 'assistant',
      content: 'Encontré esta opción.',
      turn: {
        message: 'Encontré esta opción.',
        questions: [{ key: 'color', text: '¿Algún color?', options: ['Blanco', 'Madera'] }],
        highlightedOfferIds: [offer().id],
        comparisonNotes: [{ offerId: offer().id, note: 'Cabe en 1.20 m' }],
      },
      createdAt: NOW,
    },
  ],
  offers: [offer()],
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('ChatPage', () => {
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
        if (input.endsWith('/favorites')) return Promise.resolve(json([]));
        if (input.endsWith(`/conversations/${CONVERSATION_ID}/criteria`)) {
          return Promise.resolve(json(summary));
        }
        if (input.endsWith(`/conversations/${CONVERSATION_ID}`)) {
          return Promise.resolve(json(detail));
        }
        if (input.endsWith('/conversations')) return Promise.resolve(json([summary]));
        return Promise.resolve(json({ message: 'no' }, 404));
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('pinta el historial, las ofertas destacadas con su nota y los filtros como chips', async () => {
    renderRoute(`/chat/${CONVERSATION_ID}`);
    expect(await screen.findByText('Encontré esta opción.')).toBeInTheDocument();
    expect(screen.getByText('Busco un armario')).toBeInTheDocument();
    expect(screen.getByRole('article', { name: offer().title })).toBeInTheDocument();
    expect(screen.getByText('Cabe en 1.20 m')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Blanco' })).toBeInTheDocument();

    const removeWidth = screen.getByRole('button', { name: /quitar ancho/i });
    fireEvent.click(removeWidth);
    await vi.waitFor(() => {
      expect(calls.find((call) => call.method === 'PATCH')?.body).toEqual({
        removeAttributes: ['width_cm'],
      });
    });
  });
});
