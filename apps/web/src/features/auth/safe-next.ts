/**
 * Solo rutas internas: evita que `?next=` mande a otro sitio (open redirect).
 * `//x` y `/\x` los navegadores los tratan como otro dominio.
 */
export function safeNext(value: string | null): string {
  if (!value || !value.startsWith('/')) return '/';
  if (value.startsWith('//') || value.includes('\\')) return '/';
  return value;
}
