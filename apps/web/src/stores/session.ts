import type { UserProfile } from '@asistente-compras/shared';
import { create } from 'zustand';

/**
 * Sesión en memoria. El access token nunca va a localStorage (lo leería cualquier script);
 * al recargar se pide uno nuevo con la cookie httpOnly de refresh.
 */
interface SessionState {
  accessToken: string | null;
  user: UserProfile | null;
  /** `true` cuando ya se intentó recuperar la sesión al cargar. */
  ready: boolean;
  setSession: (accessToken: string, user: UserProfile) => void;
  clear: () => void;
  markReady: () => void;
}

export const useSession = create<SessionState>()((set) => ({
  accessToken: null,
  user: null,
  ready: false,
  setSession: (accessToken, user) => {
    set({ accessToken, user, ready: true });
  },
  clear: () => {
    set({ accessToken: null, user: null, ready: true });
  },
  markReady: () => {
    set({ ready: true });
  },
}));
