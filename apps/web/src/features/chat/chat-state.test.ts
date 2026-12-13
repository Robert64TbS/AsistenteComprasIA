import { describe, expect, it } from 'vitest';
import { comparison, offer } from '@/test/fixtures';
import { IDLE, liveReducer } from './chat-state';

describe('liveReducer', () => {
  it('sigue un turno completo', () => {
    let state = liveReducer(IDLE, { type: 'send', content: 'un armario' });
    expect(state).toMatchObject({ streaming: true, pendingUser: 'un armario', stage: 'thinking' });

    state = liveReducer(state, { type: 'event', event: { type: 'status', stage: 'searching' } });
    expect(state.stage).toBe('searching');

    state = liveReducer(state, {
      type: 'event',
      event: { type: 'results', searchId: null, offers: [offer()], total: 1, storeStatuses: [] },
    });
    expect(state.results).toHaveLength(1);

    state = liveReducer(state, {
      type: 'event',
      event: { type: 'comparison', comparison: comparison() },
    });
    expect(state.comparison?.bestOfferId).toBe(offer().id);

    state = liveReducer(state, { type: 'event', event: { type: 'done' } });
    expect(state).toMatchObject({ streaming: false, pendingUser: null, stage: null });
    // Lo del turno queda a la vista.
    expect(state.results).toHaveLength(1);
  });

  it('muestra el error y deja enviar de nuevo', () => {
    const sending = liveReducer(IDLE, { type: 'send', content: 'hola' });
    const failed = liveReducer(sending, { type: 'failed', message: 'Sin conexión' });
    expect(failed).toMatchObject({ streaming: false, error: 'Sin conexión' });
    expect(liveReducer(failed, { type: 'send', content: 'hola' }).error).toBeNull();
  });
});
