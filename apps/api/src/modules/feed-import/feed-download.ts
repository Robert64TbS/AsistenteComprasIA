/** Error de importación con un mensaje que se puede guardar y mostrar (nunca lleva la URL). */
export class FeedImportError extends Error {
  override readonly name = 'FeedImportError';
}

/**
 * Descarga el feed con tiempo y tamaño máximos. El tamaño se controla mientras se lee, porque
 * `Content-Length` puede faltar o mentir.
 */
export async function downloadFeed(
  url: string,
  options: { timeoutMs: number; maxBytes: number },
): Promise<string> {
  let response: Response;
  try {
    response = await fetch(url, {
      signal: AbortSignal.timeout(options.timeoutMs),
      headers: { accept: 'text/csv, text/tab-separated-values, text/plain, */*' },
    });
  } catch (error) {
    const timedOut = error instanceof DOMException && error.name === 'TimeoutError';
    throw new FeedImportError(
      timedOut ? 'El feed no respondió a tiempo' : 'No se pudo descargar el feed',
    );
  }
  if (!response.ok) {
    throw new FeedImportError(`El servidor del feed respondió ${String(response.status)}`);
  }
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > options.maxBytes) {
    throw new FeedImportError('El feed supera el tamaño máximo (FEED_MAX_BYTES)');
  }
  if (!response.body) throw new FeedImportError('El feed vino vacío');

  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > options.maxBytes) {
      await reader.cancel();
      throw new FeedImportError('El feed supera el tamaño máximo (FEED_MAX_BYTES)');
    }
    chunks.push(value);
  }
  const buffer = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    buffer.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8').decode(buffer);
}
