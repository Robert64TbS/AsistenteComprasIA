// Sondeo de cobertura de la API de Mercado Libre Perú (Fase 0, decisión D1).
// Requiere Node 18+ (fetch nativo). Sin dependencias.
//
// Uso:
//   ML_CLIENT_ID=xxx ML_CLIENT_SECRET=yyy node probe-mercadolibre.mjs
//
// Qué hace:
//   1. Obtiene un token de aplicación (client_credentials).
//   2. Prueba los endpoints clave y anota el código HTTP.
//   3. Para cada búsqueda del dominio, mide cuántos productos de catálogo
//      salen y cuántos tienen ofertas activas en PEN.
//   4. Guarda todo en probe-result.json (sin el token).

import { writeFile } from 'node:fs/promises';

const API = 'https://api.mercadolibre.com';
const SITE = 'MPE';
const QUERIES = [
  'armario', 'ropero', 'escritorio', 'cama 2 plazas', 'sofa',
  'refrigeradora', 'lavadora', 'laptop', 'celular', 'televisor 55',
];

const { ML_CLIENT_ID, ML_CLIENT_SECRET } = process.env;
if (!ML_CLIENT_ID || !ML_CLIENT_SECRET) {
  console.error('Faltan ML_CLIENT_ID y/o ML_CLIENT_SECRET');
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getAppToken() {
  const res = await fetch(`${API}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: ML_CLIENT_ID,
      client_secret: ML_CLIENT_SECRET,
    }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Token falló: HTTP ${res.status} ${JSON.stringify(body)}`);
  return { token: body.access_token, expiresIn: body.expires_in, scope: body.scope };
}

async function call(path, token) {
  const started = Date.now();
  const res = await fetch(`${API}${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  const ms = Date.now() - started;
  const body = await res.json().catch(() => null);
  await sleep(250); // ~4 rps, conservador
  return { status: res.status, ms, body };
}

const out = { ranAt: new Date().toISOString(), site: SITE, token: {}, endpoints: [], coverage: [] };

const { token, expiresIn, scope } = await getAppToken();
out.token = { expiresIn, scope };
console.log(`Token OK (expira en ${expiresIn}s)`);

// 1. Endpoints clave, con y sin token
const probes = [
  `/sites/${SITE}`,
  `/sites/${SITE}/search?q=armario&limit=5`,
  `/products/search?status=active&site_id=${SITE}&q=armario&limit=5`,
  `/highlights/${SITE}/category/${SITE}1574`,
];
for (const path of probes) {
  for (const withToken of [true, false]) {
    const r = await call(path, withToken ? token : null);
    const msg = r.body && typeof r.body === 'object' ? r.body.message ?? r.body.error ?? null : null;
    out.endpoints.push({ path, withToken, status: r.status, ms: r.ms, message: msg });
    console.log(`${r.status}  ${withToken ? 'token ' : 'anónimo'}  ${path}`);
  }
}

// 2. Cobertura por catálogo
for (const q of QUERIES) {
  const s = await call(
    `/products/search?status=active&site_id=${SITE}&q=${encodeURIComponent(q)}&limit=20`,
    token,
  );
  const row = { query: q, searchStatus: s.status, catalogTotal: s.body?.paging?.total ?? null,
    sampled: 0, withOffers: 0, offersSample: [] };

  if (s.status === 200 && Array.isArray(s.body?.results)) {
    const products = s.body.results.slice(0, 5);
    row.sampled = products.length;
    for (const p of products) {
      const it = await call(`/products/${p.id}/items?limit=10`, token);
      const items = Array.isArray(it.body?.results) ? it.body.results : [];
      const pen = items.filter((i) => i.currency_id === 'PEN');
      if (pen.length > 0) row.withOffers += 1;
      row.offersSample.push({ productId: p.id, name: p.name, itemsStatus: it.status, offersPEN: pen.length });
    }
  }
  out.coverage.push(row);
  console.log(`${q.padEnd(16)} catálogo=${row.catalogTotal ?? '-'}  con ofertas=${row.withOffers}/${row.sampled}  (HTTP ${row.searchStatus})`);
}

await writeFile(new URL('./probe-result.json', import.meta.url), JSON.stringify(out, null, 2));
console.log('\nResultado guardado en probe-result.json. Pásamelo para analizarlo.');
