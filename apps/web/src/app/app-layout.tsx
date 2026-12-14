import { useQueryClient } from '@tanstack/react-query';
import { NavLink, Outlet, useNavigate } from 'react-router';
import { useNotifications } from '@/features/notifications/notifications-api';
import { apiFetch } from '@/lib/api/client';
import { cn } from '@/lib/utils';
import { useCompare } from '@/stores/compare';
import { useSession } from '@/stores/session';

const NAV_ITEMS = [
  { to: '/', label: 'Inicio', end: true },
  { to: '/chat', label: 'Asistente', end: false },
  { to: '/catalogo', label: 'Catálogo', end: false },
  { to: '/comparar', label: 'Comparar', end: false },
  { to: '/favoritos', label: 'Favoritos', end: false },
] as const;

const linkClass = ({ isActive }: { isActive: boolean }) =>
  cn(
    'whitespace-nowrap rounded-md px-3 py-2 text-sm text-muted-foreground transition-colors hover:text-foreground',
    isActive && 'bg-accent text-foreground',
  );

function SessionLink() {
  const user = useSession((state) => state.user);
  const ready = useSession((state) => state.ready);
  const navigate = useNavigate();
  const client = useQueryClient();
  if (!ready) return null;
  if (!user) {
    return (
      <NavLink to="/login" className={linkClass}>
        Ingresar
      </NavLink>
    );
  }
  const logout = async () => {
    try {
      await apiFetch('/auth/logout', { method: 'POST' });
    } finally {
      useSession.getState().clear();
      client.clear();
      await navigate('/');
    }
  };
  return (
    <button
      type="button"
      className={linkClass({ isActive: false })}
      title={user.email}
      onClick={() => {
        void logout();
      }}
    >
      Salir
    </button>
  );
}

function NoticesLink() {
  const loggedIn = useSession((state) => state.accessToken !== null);
  const notifications = useNotifications();
  if (!loggedIn) return null;
  const unread = notifications.data?.unread ?? 0;
  return (
    <li>
      <NavLink to="/avisos" className={linkClass}>
        Avisos
        {unread > 0 && (
          <span className="ml-1 rounded-full bg-primary px-1.5 text-xs text-primary-foreground">
            {unread}
            <span className="sr-only"> sin leer</span>
          </span>
        )}
      </NavLink>
    </li>
  );
}

/** Layout base: cabecera, contenido y pie. Mobile-first: la navegación hace scroll horizontal. */
export function AppLayout() {
  const compareCount = useCompare((state) => state.ids.length);
  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#contenido"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:rounded-md focus:bg-background focus:px-3 focus:py-2"
      >
        Saltar al contenido
      </a>
      <header className="border-b">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2">
          <NavLink to="/" className="font-semibold tracking-tight">
            Asistente de Compras
          </NavLink>
          <nav aria-label="Principal" className="-mx-1 max-w-full overflow-x-auto">
            <ul className="flex items-center gap-1">
              {NAV_ITEMS.map((item) => (
                <li key={item.to}>
                  <NavLink to={item.to} end={item.end} className={linkClass}>
                    {item.label}
                    {item.to === '/comparar' && compareCount > 0 && (
                      <span className="ml-1 rounded-full bg-primary px-1.5 text-xs text-primary-foreground">
                        {compareCount}
                      </span>
                    )}
                  </NavLink>
                </li>
              ))}
              <NoticesLink />
              <li>
                <SessionLink />
              </li>
            </ul>
          </nav>
        </div>
      </header>

      <main id="contenido" className="mx-auto w-full max-w-6xl flex-1 px-4 py-8">
        <Outlet />
      </main>

      <footer className="border-t">
        <div className="mx-auto w-full max-w-6xl px-4 py-4 text-xs text-muted-foreground">
          Precios y disponibilidad vienen de cada tienda, con su fecha de consulta.
        </div>
      </footer>
    </div>
  );
}
