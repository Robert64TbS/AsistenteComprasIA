const PEN = new Intl.NumberFormat('es-PE', {
  style: 'currency',
  currency: 'PEN',
  minimumFractionDigits: 2,
});

export function formatPrice(amount: number, currency = 'PEN'): string {
  if (currency === 'PEN') return PEN.format(amount).replace(/\u00a0/g, ' ');
  return `${currency} ${amount.toFixed(2)}`;
}

const DATE_TIME = new Intl.DateTimeFormat('es-PE', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'America/Lima',
});

/** "hace 5 min", "hace 3 h"; con más de un día, la fecha. */
export function formatFetchedAt(iso: string, now: Date = new Date()): string {
  const minutes = Math.round((now.getTime() - Date.parse(iso)) / 60_000);
  if (minutes < 1) return 'hace un momento';
  if (minutes < 60) return `hace ${minutes} min`;
  if (minutes < 24 * 60) return `hace ${Math.round(minutes / 60)} h`;
  return DATE_TIME.format(new Date(iso));
}

export const AVAILABILITY_LABEL = {
  in_stock: 'En stock',
  low_stock: 'Pocas unidades',
  out_of_stock: 'Agotado',
  unknown: 'Consultar stock',
} as const;
