/** Texto de un monto para el usuario: `S/ 799.90` en soles, `USD 120.00` en otra moneda. */
export function formatMoney(amount: number, currency: string): string {
  const prefix = currency === 'PEN' ? 'S/' : currency;
  return `${prefix} ${amount.toFixed(2)}`;
}
