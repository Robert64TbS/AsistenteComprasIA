import { ProviderError } from '../../integrations';
import { withRetry } from '../internal/retry';

const options = (overrides: Partial<Parameters<typeof withRetry>[1]> = {}) => ({
  maxRetries: 2,
  deadline: Date.now() + 5000,
  signal: new AbortController().signal,
  baseDelayMs: 1,
  random: () => 0.5,
  ...overrides,
});

describe('withRetry', () => {
  it('reintenta errores transitorios hasta el máximo', async () => {
    const run = jest.fn().mockRejectedValue(ProviderError.fromHttpStatus('x', 503, 'caída'));
    await expect(withRetry(run, options())).rejects.toThrow('caída');
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('no reintenta 4xx', async () => {
    const run = jest.fn().mockRejectedValue(ProviderError.fromHttpStatus('x', 404, 'no existe'));
    await expect(withRetry(run, options())).rejects.toThrow('no existe');
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('devuelve el resultado si un reintento funciona', async () => {
    const run = jest
      .fn()
      .mockRejectedValueOnce(ProviderError.fromHttpStatus('x', 429, 'límite', 5))
      .mockResolvedValue('ok');
    await expect(withRetry(run, options())).resolves.toBe('ok');
  });

  it('no reintenta si la espera no cabe en el deadline', async () => {
    const run = jest
      .fn()
      .mockRejectedValue(ProviderError.fromHttpStatus('x', 429, 'límite', 10_000));
    await expect(withRetry(run, options({ deadline: Date.now() + 1000 }))).rejects.toThrow(
      'límite',
    );
    expect(run).toHaveBeenCalledTimes(1);
  });
});
