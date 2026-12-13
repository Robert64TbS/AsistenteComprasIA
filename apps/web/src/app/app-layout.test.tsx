import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { useSession } from '@/stores/session';
import { renderRoute } from '@/test/render';

describe('AppLayout', () => {
  beforeEach(() => {
    useSession.setState({ accessToken: null, user: null, ready: true });
  });

  it('muestra cabecera, navegación y la portada', () => {
    renderRoute('/');
    expect(screen.getByRole('navigation', { name: 'Principal' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/compara productos/i);
    expect(screen.getByRole('link', { name: 'Inicio' })).toHaveAttribute('aria-current', 'page');
    for (const name of ['Asistente', 'Catálogo', 'Comparar', 'Favoritos', 'Ingresar']) {
      expect(screen.getByRole('link', { name })).toBeInTheDocument();
    }
  });

  it('muestra la página 404 en una ruta desconocida', () => {
    renderRoute('/no-existe');
    expect(screen.getByRole('heading', { name: 'Página no encontrada' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Volver al inicio' })).toHaveAttribute('href', '/');
  });

  it('el asistente pide iniciar sesión si no hay cuenta', () => {
    renderRoute('/chat');
    expect(screen.getByRole('link', { name: 'Iniciar sesión' })).toHaveAttribute(
      'href',
      '/login?next=/chat',
    );
  });
});
