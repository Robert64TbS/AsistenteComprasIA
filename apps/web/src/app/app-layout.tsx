import { NavLink, Outlet } from 'react-router';
import { cn } from '@/lib/utils';

const NAV_ITEMS = [{ to: '/', label: 'Inicio' }] as const;

/** Layout base: cabecera, contenido y pie. Mobile-first; las secciones se suman en la Fase 9. */
export function AppLayout() {
  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#contenido"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:rounded-md focus:bg-background focus:px-3 focus:py-2"
      >
        Saltar al contenido
      </a>
      <header className="border-b">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between gap-4 px-4">
          <NavLink to="/" className="font-semibold tracking-tight">
            Asistente de Compras
          </NavLink>
          <nav aria-label="Principal">
            <ul className="flex items-center gap-1">
              {NAV_ITEMS.map((item) => (
                <li key={item.to}>
                  <NavLink
                    to={item.to}
                    end
                    className={({ isActive }) =>
                      cn(
                        'rounded-md px-3 py-2 text-sm text-muted-foreground transition-colors hover:text-foreground',
                        isActive && 'bg-accent text-foreground',
                      )
                    }
                  >
                    {item.label}
                  </NavLink>
                </li>
              ))}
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
