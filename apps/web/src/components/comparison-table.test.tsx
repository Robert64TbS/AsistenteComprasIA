import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { comparison } from '@/test/fixtures';
import { ComparisonTable } from './comparison-table';

describe('ComparisonTable', () => {
  it('muestra cada oferta, sus totales y la razón de la mejor opción', () => {
    render(<ComparisonTable comparison={comparison()} />);
    expect(screen.getByRole('table', { name: 'Comparación de ofertas' })).toBeInTheDocument();
    expect(screen.getAllByText(/Armario/).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('Menor total')).toBeInTheDocument();
    expect(screen.getByText(/919/)).toBeInTheDocument();
  });
});
