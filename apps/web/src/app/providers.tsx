import { QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { refreshSession } from '@/lib/api/client';
import { createQueryClient } from '@/lib/query-client';
import { useSession } from '@/stores/session';

/** Al cargar intenta recuperar la sesión con la cookie de refresh (si no hay, queda anónimo). */
function SessionBootstrap() {
  useEffect(() => {
    let active = true;
    void refreshSession().finally(() => {
      if (active) useSession.getState().markReady();
    });
    return () => {
      active = false;
    };
  }, []);
  return null;
}

export function AppProviders({ children }: { children: ReactNode }) {
  const [client] = useState(createQueryClient);
  return (
    <QueryClientProvider client={client}>
      <SessionBootstrap />
      {children}
    </QueryClientProvider>
  );
}
