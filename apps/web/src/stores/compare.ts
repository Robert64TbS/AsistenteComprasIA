import { MAX_COMPARE_OFFERS } from '@asistente-compras/shared';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/** Lista de comparación (hasta 4 ofertas). Se guarda en localStorage: solo son IDs. */
interface CompareState {
  ids: string[];
  /** Agrega o quita. Devuelve `false` si la lista está llena. */
  toggle: (id: string) => boolean;
  remove: (id: string) => void;
  replace: (ids: string[]) => void;
  clear: () => void;
}

export const useCompare = create<CompareState>()(
  persist(
    (set, get) => ({
      ids: [],
      toggle: (id) => {
        const { ids } = get();
        if (ids.includes(id)) {
          set({ ids: ids.filter((current) => current !== id) });
          return true;
        }
        if (ids.length >= MAX_COMPARE_OFFERS) return false;
        set({ ids: [...ids, id] });
        return true;
      },
      remove: (id) => {
        set({ ids: get().ids.filter((current) => current !== id) });
      },
      replace: (ids) => {
        set({ ids: [...new Set(ids)].slice(0, MAX_COMPARE_OFFERS) });
      },
      clear: () => {
        set({ ids: [] });
      },
    }),
    { name: 'comparar' },
  ),
);
