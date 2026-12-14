#!/usr/bin/env node
// Prueba de carga sin dependencias (Fase 12, docs/DEPLOYMENT.md §8).
//
//   node scripts/load-test.mjs --url http://localhost:3000 --users 50 --seconds 30
//
// Cada usuario virtual repite en bucle una mezcla de peticiones públicas: salud, tiendas,
// categorías y búsqueda (la búsqueda se repite con pocos textos, así que casi todas salen de
// la caché, como pasa con las búsquedas populares). Reporta peticiones por segundo, latencia
// p50/p95/p99 por ruta, errores y respuestas 429 (límite de peticiones) por separado.
//
// --spoof-ip manda una IP distinta por usuario en X-Forwarded-For. Solo sirve contra una API
// con TRUST_PROXY>=1 y sirve para medir capacidad sin que el límite por IP corte la prueba.
// Nunca lo uses contra un servidor que no es tuyo.

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .map((arg, index, all) =>
      arg.startsWith('--')
        ? [arg.slice(2), all[index + 1] && !all[index + 1].startsWith('--') ? all[index + 1] : 'true']
        : null,
    )
    .filter(Boolean),
);

const baseUrl = (args.url ?? 'http://localhost:3000').replace(/\/$/, '');
const users = Number(args.users ?? 20);
const seconds = Number(args.seconds ?? 20);
const spoofIp = args['spoof-ip'] === 'true';
const searchTexts = ['laptop', 'refrigeradora', 'zapatillas', 'celular', 'televisor'];

const routes = [
  { name: 'GET /health', weight: 1, run: (headers) => fetch(`${baseUrl}/health`, { headers }) },
  {
    name: 'GET /api/v1/stores',
    weight: 3,
    run: (headers) => fetch(`${baseUrl}/api/v1/stores`, { headers }),
  },
  {
    name: 'GET /api/v1/categories',
    weight: 3,
    run: (headers) => fetch(`${baseUrl}/api/v1/categories`, { headers }),
  },
  {
    name: 'POST /api/v1/search',
    weight: 3,
    run: (headers) =>
      fetch(`${baseUrl}/api/v1/search`, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({
          text: searchTexts[Math.floor(Math.random() * searchTexts.length)],
        }),
      }),
  },
];
const weighted = routes.flatMap((route) => Array.from({ length: route.weight }, () => route));

const stats = new Map(routes.map((route) => [route.name, { ok: 0, limited: 0, errors: 0, ms: [] }]));
const deadline = Date.now() + seconds * 1000;

async function virtualUser(index) {
  const headers = spoofIp ? { 'x-forwarded-for': `10.${(index >> 8) & 255}.${index & 255}.7` } : {};
  while (Date.now() < deadline) {
    const route = weighted[Math.floor(Math.random() * weighted.length)];
    const stat = stats.get(route.name);
    const started = performance.now();
    try {
      const response = await route.run(headers);
      await response.arrayBuffer();
      const elapsed = performance.now() - started;
      if (response.status === 429) stat.limited += 1;
      else if (response.ok) {
        stat.ok += 1;
        stat.ms.push(elapsed);
      } else stat.errors += 1;
    } catch {
      stat.errors += 1;
    }
  }
}

const percentile = (sorted, p) =>
  sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] : 0;

console.log(`Carga contra ${baseUrl}: ${users} usuarios durante ${seconds}s${spoofIp ? ' (IP por usuario)' : ''}`);
const started = Date.now();
await Promise.all(Array.from({ length: users }, (_, index) => virtualUser(index)));
const elapsedSeconds = (Date.now() - started) / 1000;

let totalOk = 0;
let totalErrors = 0;
let totalLimited = 0;
const rows = [];
for (const [name, stat] of stats) {
  const sorted = stat.ms.sort((a, b) => a - b);
  totalOk += stat.ok;
  totalErrors += stat.errors;
  totalLimited += stat.limited;
  rows.push({
    ruta: name,
    ok: stat.ok,
    '429': stat.limited,
    errores: stat.errors,
    'p50 ms': Math.round(percentile(sorted, 50)),
    'p95 ms': Math.round(percentile(sorted, 95)),
    'p99 ms': Math.round(percentile(sorted, 99)),
  });
}
console.table(rows);
console.log(
  `Total: ${totalOk} ok, ${totalLimited} limitadas (429), ${totalErrors} errores, ` +
    `${(totalOk / elapsedSeconds).toFixed(1)} peticiones ok por segundo`,
);
// Falla (código 1) si hubo errores de verdad: útil para usarlo en un pipeline.
process.exitCode = totalErrors > 0 ? 1 : 0;
