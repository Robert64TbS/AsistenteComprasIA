import type { PriceHistory } from '@asistente-compras/shared';
import { formatPrice } from '@/lib/format';

const WIDTH = 600;
const HEIGHT = 180;
const PAD = { top: 12, right: 12, bottom: 24, left: 12 };

const DAY = new Intl.DateTimeFormat('es-PE', {
  day: 'numeric',
  month: 'short',
  timeZone: 'America/Lima',
});

interface Props {
  history: PriceHistory;
  /** Para pruebas: "ahora" fijo. */
  now?: Date;
}

/**
 * Gráfico escalonado del precio (el precio se mantiene hasta el siguiente cambio). SVG propio,
 * sin librería de gráficos: es una sola serie. La tabla de abajo da los mismos datos a lectores
 * de pantalla y a quien prefiera leer números.
 */
export function PriceHistoryChart({ history, now = new Date() }: Props) {
  const { points, stats, currency } = history;
  const start = Date.parse(points[0]?.at ?? now.toISOString());
  const end = now.getTime();
  const span = Math.max(end - start, 1);
  const range = Math.max(stats.max - stats.min, 1);
  const x = (time: number) => PAD.left + ((time - start) / span) * (WIDTH - PAD.left - PAD.right);
  const y = (price: number) =>
    PAD.top + (1 - (price - stats.min) / range) * (HEIGHT - PAD.top - PAD.bottom);

  let path = '';
  points.forEach((point, index) => {
    const px = x(Date.parse(point.at));
    const py = y(point.price);
    path += index === 0 ? `M${px},${py}` : `H${px}V${py}`;
  });
  if (points.length > 0) path += `H${x(end)}V${y(stats.current)}`;

  const summary =
    points.length < 2
      ? `Sin cambios de precio registrados. Precio actual ${formatPrice(stats.current, currency)}.`
      : `Precio actual ${formatPrice(stats.current, currency)}. Mínimo ${formatPrice(stats.min, currency)} y máximo ${formatPrice(stats.max, currency)} en los últimos ${history.days} días.`;

  return (
    <figure className="flex flex-col gap-2">
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={summary}
        className="h-auto w-full text-primary"
      >
        <line
          x1={PAD.left}
          x2={WIDTH - PAD.right}
          y1={y(stats.min)}
          y2={y(stats.min)}
          className="stroke-border"
          strokeDasharray="4 4"
        />
        {path && (
          <path
            d={path}
            fill="none"
            stroke="currentColor"
            strokeWidth={2.5}
            strokeLinejoin="round"
          />
        )}
        <text x={PAD.left} y={HEIGHT - 6} className="fill-muted-foreground text-[11px]">
          {DAY.format(new Date(start))}
        </text>
        <text
          x={WIDTH - PAD.right}
          y={HEIGHT - 6}
          textAnchor="end"
          className="fill-muted-foreground text-[11px]"
        >
          Hoy
        </text>
      </svg>
      <figcaption className="text-sm text-muted-foreground">{summary}</figcaption>
      {points.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer">Ver los cambios ({points.length})</summary>
          <table className="mt-2 w-full text-left">
            <thead>
              <tr>
                <th className="py-1 font-medium">Fecha</th>
                <th className="py-1 font-medium">Precio</th>
              </tr>
            </thead>
            <tbody>
              {points.map((point) => (
                <tr key={point.at} className="border-t">
                  <td className="py-1">{DAY.format(new Date(point.at))}</td>
                  <td className="py-1">{formatPrice(point.price, currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </figure>
  );
}
