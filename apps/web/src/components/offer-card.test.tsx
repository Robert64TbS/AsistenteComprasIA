import { fireEvent, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { useCompare } from '@/stores/compare';
import { offer } from '@/test/fixtures';
import { renderWithProviders } from '@/test/render';
import { OfferCard } from './offer-card';

describe('OfferCard', () => {
  beforeEach(() => {
    useCompare.getState().clear();
  });

  it('marca DEMO, abre la tienda en otra pestaña sin referrer y agrega al comparador', () => {
    renderWithProviders(<OfferCard offer={offer()} note="Entra en tu espacio" />);
    expect(screen.getByText('DEMO')).toBeInTheDocument();
    expect(screen.getByText('Entra en tu espacio')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: /ver en tienda demo/i });
    expect(link).toHaveAttribute('href', 'https://tienda.example/armario');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
    expect(link.getAttribute('rel')).toContain('noreferrer');

    fireEvent.click(screen.getByRole('button', { name: /comparar/i }));
    expect(useCompare.getState().ids).toEqual([offer().id]);
  });

  it('no marca DEMO en ofertas reales', () => {
    renderWithProviders(<OfferCard offer={offer({ isDemo: false })} />);
    expect(screen.queryByText('DEMO')).not.toBeInTheDocument();
  });
});
