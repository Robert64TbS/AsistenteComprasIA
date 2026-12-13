import type { ChatStreamEvent, Comparison, OfferSummary } from '@asistente-compras/shared';

/** Lo que llega por el stream mientras dura un turno. Lo guardado se relee al terminar. */
export interface LiveTurn {
  streaming: boolean;
  /** Mensaje que se acaba de enviar y todavía no está en el historial. */
  pendingUser: string | null;
  stage: 'thinking' | 'searching' | null;
  results: OfferSummary[];
  comparison: Comparison | null;
  error: string | null;
}

export const IDLE: LiveTurn = {
  streaming: false,
  pendingUser: null,
  stage: null,
  results: [],
  comparison: null,
  error: null,
};

export type LiveAction =
  | { type: 'send'; content: string }
  | { type: 'event'; event: ChatStreamEvent }
  | { type: 'failed'; message: string };

export function liveReducer(state: LiveTurn, action: LiveAction): LiveTurn {
  switch (action.type) {
    case 'send':
      // La comparación y los resultados del turno anterior se quedan a la vista hasta que
      // lleguen los nuevos.
      return {
        ...state,
        streaming: true,
        pendingUser: action.content,
        stage: 'thinking',
        error: null,
      };
    case 'failed':
      return { ...state, streaming: false, stage: null, error: action.message };
    case 'event': {
      const { event } = action;
      switch (event.type) {
        case 'status':
          return { ...state, stage: event.stage };
        case 'results':
          return { ...state, results: event.offers };
        case 'comparison':
          return { ...state, comparison: event.comparison };
        case 'error':
          return { ...state, error: event.message };
        case 'done':
          return { ...state, streaming: false, stage: null, pendingUser: null };
        case 'accepted':
        case 'criteria':
        case 'turn':
          return state;
      }
    }
  }
}
