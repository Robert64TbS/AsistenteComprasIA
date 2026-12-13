# Fixtures de Mercado Libre: SINTÉTICOS

Estos JSON **no fueron grabados de la API real**: no hay credenciales en este entorno. Se
armaron a partir de la documentación pública de ML y de las respuestas citadas en
`docs/INTEGRATIONS.md` §2.3, con IDs, precios y vendedores inventados.

Cuando tengas credenciales, corre la prueba en vivo y reemplaza estos archivos por respuestas
reales (quitando cualquier dato de vendedores que no haga falta):

```bash
ML_LIVE_TESTS=true ML_CLIENT_ID=... ML_CLIENT_SECRET=... pnpm --filter api test -- mercadolibre.live
```

- `catalog-search.json`: `GET /products/search?status=active&site_id=MPE&q=refrigeradora`
- `product-items-MPE20001.json`: `GET /products/MPE20001/items`
- `items-multiget.json`: `GET /items?ids=MPE600000001,MPE600000002,MPE600000003`
- `site-search.json`: `GET /sites/MPE/search?q=ropero` (hoy responde 403 a apps comunes)
