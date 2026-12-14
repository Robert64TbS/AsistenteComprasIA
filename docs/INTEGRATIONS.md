# Integraciones con tiendas

> Estado: **Fase 0 (investigación)** · Investigado el 2026-12-10 · Se debe re-verificar al iniciar la Fase 6.

## 0. Cómo leer este documento

- **Verificado**: confirmado en documentación oficial o en varias fuentes independientes coincidentes.
- **Reportado**: lo dicen fuentes no oficiales (issues, PRs, quejas públicas). Probable, pero sin confirmación oficial.
- **No verificado**: no pude comprobarlo hoy; queda como tarea de la Fase 6.

Limitaciones de esta investigación: el sitio `developers.mercadolibre.com.*` rechazó la descarga automática de páginas, y el entorno de trabajo no tiene permiso de red hacia `api.mercadolibre.com`, así que **no pude probar los endpoints en vivo**. La primera tarea de la Fase 6 es un script de sondeo (ver §5).

---

## 1. Contrato común `StoreProvider`

```ts
export interface StoreProvider {
  readonly code: string;                 // 'mercadolibre_pe'
  readonly capabilities: {
    search: boolean;
    details: boolean;
    availability: boolean;
    shippingCost: boolean;
  };
  searchProducts(q: ProductSearchQuery, ctx: ProviderContext): Promise<ProviderSearchResult>;
  getProductDetails(externalId: string, ctx: ProviderContext): Promise<NormalizedOffer | null>;
  getAvailability(externalIds: string[], ctx: ProviderContext): Promise<AvailabilityInfo[]>;
  healthCheck(): Promise<ProviderHealth>;
}

interface ProviderContext { signal: AbortSignal; requestId: string; }

interface ProviderSearchResult {
  offers: NormalizedOffer[];
  total?: number;           // si la tienda lo informa
  hasMore: boolean;
  warnings: string[];       // p. ej. "búsqueda limitada a productos de catálogo"
}
```

- Cada conector es una clase en `integrations/connectors/<tienda>/` con su cliente HTTP, su mapper y sus fixtures de prueba.
- `StoreProviderRegistry` registra los conectores y solo entrega a `Product Search` los que tienen `integrationStatus = ACTIVE` (o `DEMO` en dev).
- Un conector sin acceso autorizado implementa la interfaz lanzando `ProviderUnavailableError`, y su tienda queda en `PLANNED`/`UNAVAILABLE`. Activarlo después = implementar los métodos y cambiar el estado.

### Ficha que se completa antes de implementar cada conector

| Campo | Contenido |
|---|---|
| Disponibilidad de API | ¿Existe? ¿Pública, para socios, para vendedores? |
| Autenticación | Tipo, vida de los tokens, quién debe autorizar |
| Restricciones | Endpoints bloqueados, términos de uso |
| Límites | Rate limits documentados u observados |
| Permisos comerciales | ¿Podemos mostrar sus datos y enlazar? ¿Requiere acuerdo? |
| Información disponible | Campos útiles para el modelo común |

---

## 2. Mercado Libre Perú (`site_id = MPE`)

### 2.1 Ficha

| Campo | Situación |
|---|---|
| **Disponibilidad** | API REST oficial en `https://api.mercadolibre.com`, con portal de desarrolladores. **Verificado.** |
| **Autenticación** | OAuth 2.0. Flujo `authorization_code` (usuario de ML autoriza la app) y `refresh_token`; el access token dura horas y el refresh token es de un solo uso. La app también puede obtener un token propio con `client_credentials`. Ver [documentación OAuth](https://developers.mercadolibre.com.ar/gestion-de-identidades-y-accesos-oauth-y-tokens). *Duraciones exactas: no verificado hoy, revisar en Fase 6.* |
| **Restricción crítica: búsqueda pública** | `GET /sites/{SITE_ID}/search?q=` devuelve **HTTP 403 "forbidden"** a aplicaciones comunes, con token válido o sin él. **Reportado** por varias fuentes independientes en 2026 para MLB (Brasil) y MLA (Argentina) (ver §2.3). No encontré confirmación para MPE en particular, pero no hay motivos para pensar que Perú sea distinto. |
| **Restricción: búsqueda de ítems de otro vendedor** | `/users/{seller}/items/search` para un vendedor distinto del dueño del token responde "Searching another user items is restricted". **Reportado.** |
| **Lo que sigue funcionando (reportado)** | `/products/search?site_id=...&q=` (búsqueda en el **catálogo de productos**), `/products/{id}/items` (ofertas de vendedores para un producto de catálogo), `/items?ids=` (detalle de ítems), con token de aplicación. Una fuente reporta también 403 en `/highlights` (más vendidos). |
| **Límites de solicitudes** | ML responde 429 al exceder el límite; hay una sección oficial sobre el error 429. Cifras exactas por app: **no verificado**. Diseñamos con límite conservador configurable (`ML_MAX_RPS`, inicial 5 rps) y respeto de `Retry-After`. |
| **Permisos comerciales** | Mostrar datos y enlazar al ítem en ML es el uso normal de la API. Acceso ampliado (p. ej. reabrir búsqueda) parece requerir certificación/programa de partners, que según el reporte de Reclame AQUI exige volumen transaccional. **Reportado.** Existe un Programa de Afiliados de ML (confirmado para Argentina, México, Chile y Brasil); **para Perú no encontré página oficial**. |
| **Información disponible** | Título, precio, moneda, condición, imágenes, atributos estructurados (marca, modelo, GTIN cuando el vendedor lo carga, medidas), stock aproximado, envío gratis, categoría, permalink. |

### 2.2 Estrategia de conector propuesta

1. **Búsqueda principal vía catálogo**: `/products/search` → para cada producto, `/products/{id}/items` → elegir ofertas (nuevas, en PEN, con stock).
   - Ventaja: los productos de catálogo traen **ID de catálogo y atributos normalizados por ML**, que sirven directamente para el matching *idéntico* (`MatchMethod.STORE_CATALOG_ID`) y para GTIN.
   - Desventaja: solo cubre productos catalogados. Muebles genéricos (como armarios de fabricantes pequeños) a menudo **no están en catálogo**. Esto afecta directamente al caso de uso del brief.
2. **Búsqueda por `/sites/MPE/search`** detrás de un flag `ML_PUBLIC_SEARCH_ENABLED=false`. Si un día se reabre (o se obtiene acceso de partner), se activa sin tocar el motor. Con circuit breaker: un 403 lo apaga por 6 h.
3. **Detalle y disponibilidad** con `/items?ids=` en lotes (multiget), para refrescos en segundo plano.
4. **Token de app** (`client_credentials`) guardado en Redis con expiración; un solo proceso lo renueva (lock en Redis) para no pisarse.
5. **Sin scraping de mercadolibre.com.pe** como plan B. Va contra el principio del brief y contra los términos del sitio.

### 2.4 Implementación (Fase 6, 2026-12-13)

Código en `apps/api/src/modules/integrations/connectors/mercadolibre/`. Sigue la estrategia de
§2.2 tal cual, con estos detalles:

- **Sin credenciales** (`ML_CLIENT_ID`, `ML_CLIENT_SECRET`) el conector no hace ninguna petición
  y la tienda sale en `storeStatuses` como "no configurada".
- **Catálogo**: hasta `ML_CATALOG_PRODUCTS_PER_SEARCH` productos (6) y `ML_ITEMS_PER_PRODUCT`
  ofertas por producto (5), 3 productos en paralelo, y un `/items?ids=` por cada 20 ítems. Un
  producto sin ofertas (404) o que falla no tumba la búsqueda; si fallan todos, sí. Si falla
  `/items`, las ofertas salen con los datos del catálogo y el enlace estándar del ítem.
- **Búsqueda pública** solo con `ML_PUBLIC_SEARCH_ENABLED=true`. Un 403 la pausa 6 h en ese
  proceso y la misma búsqueda sigue por catálogo.
- **Token** de aplicación en Redis (`ml:app-token`) hasta un minuto antes de vencer; lo pide un
  solo proceso (lock `ml:app-token:lock`); un 401 lo renueva y reintenta una vez.
- **Límite** de `ML_MAX_RPS` peticiones por segundo compartido entre instancias (ventana de un
  segundo en Redis). Los 429 y 5xx los reintenta el motor respetando `Retry-After`.
- **Mapper**: marca, modelo (o MPN) y GTIN a columnas propias; atributos conocidos a las claves
  de los filtros (`width_cm`, `ram_gb`, `screen_in`, `capacity_l`, `no_frost`…) con conversión
  de unidades (mm, m, TB, pulgadas); el resto con su ID en minúsculas. Solo enlaces a
  `mercadolibre.com.pe`. Dominios de ML → categorías internas en `ML_DOMAIN_TO_CATEGORY`.
- **No verificado** (falta correr la prueba en vivo con credenciales): la forma exacta de las
  respuestas para MPE, los nombres de dominio (`MPE-WARDROBES`…) y de atributos, y la cobertura
  real del catálogo. Los fixtures de las pruebas son **sintéticos** (ver su README).

Para medir la cobertura (tarea 3 de §6) basta con:

```bash
ML_LIVE_TESTS=true ML_CLIENT_ID=... ML_CLIENT_SECRET=... pnpm --filter api test -- mercadolibre.live
```

Imprime una tabla por búsqueda (productos en catálogo, ofertas en soles, con categoría). Con
eso se cierra D1.

### 2.3 Fuentes

- Queja pública sobre 403 en `/sites/MLB/search` con token válido, y respuesta de Mercado Livre derivando a canales técnicos (jun 2026): [Reclame AQUI](https://www.reclameaqui.com.br/mercado-livre/erro-403-forbidden-no-endpoint-de-busca-publica-de-anuncios-da-api-do-mercado-livre_kl_Q1h2_x_sPnREJ/)
- PR que documenta 403 en `/sites/MLA/search` "desde IPs residenciales y cloud, con o sin Authorization" (oct 2026): [mtfrat/baratoya#3](https://github.com/mtfrat/baratoya/pull/3)
- PR que reemplaza la búsqueda por `/products/search` + `/products/{id}/items` (oct 2026): [Bruwaltech/bruwal-tienda#75](https://github.com/Bruwaltech/bruwal-tienda/pull/75)
- PR que mide `/products/search` y `/products/{id}/items` funcionando con token de app, y 403 en `/sites/MLA/search` y `/highlights` (23 oct 2026): [la-pichincha#127](https://github.com/luismarceloescudero-debug/la-pichincha/pull/127)
- PR que reporta bloqueo de `/sites/MLB/search` "para aplicativos comunes" (oct 2026): [naicks69/promo-es#9](https://github.com/naicks69/promo-es/pull/9)
- Documentación oficial: [OAuth y tokens](https://developers.mercadolibre.com.ar/gestion-de-identidades-y-accesos-oauth-y-tokens), [Ítems y búsquedas](https://developers.mercadolibre.com.ar/items-y-busquedas), [Error 429](https://developers.mercadolibre.com.ar/en_us/locate-property/rate-limit-429-error)
- Programa de afiliados ML: [México](https://www.mercadolibre.com.mx/l/afiliados), [Argentina](https://www.mercadolibre.com.ar/l/afiliados), [Chile](https://www.mercadolibre.cl/l/primeros-pasos-empieza-a-recomendar)

---

## 3. Falabella Perú (falabella.com)

| Campo | Situación |
|---|---|
| **Disponibilidad** | Existe la **Falabella Seller Center API** ([developers.falabella.com](https://developers.falabella.com/reference/getting-started)), con endpoints para Chile, Colombia, México y **Perú**. **Verificado.** |
| **Para quién** | Para **vendedores** que gestionan **sus propios** productos y pedidos (importar productos, migrar órdenes). No expone búsqueda del catálogo público ni productos de otros vendedores. **Verificado** en la doc de introducción. |
| **Autenticación** | `UserID` + `Signature` (firma con API key del vendedor) como parámetros, más `User-Agent` obligatorio con formato `SellerId/Lenguaje/Versión` desde nov 2022. |
| **Límites** | 30 solicitudes por 3 segundos; más que eso devuelve `E429`. Throttling adicional para feeds. |
| **Afiliados** | "Creators F": enlaces rastreados con comisión del 6 % al 15 %, panel de hasta 30 links activos. **No ofrece feed ni API de datos.** Confirmado para Chile ([24horas](https://www.24horas.cl/publireportajes/creators-f-programa-afiliados-paga-recomendar-productos), [falabella.com/creators](https://www.falabella.com/falabella-cl/page/creators)); disponibilidad en Perú **no verificada**. |
| **Permisos comerciales** | No hay mecanismo autorizado para consultar el catálogo como tercero. Haría falta un **acuerdo directo** (feed de productos para comparadores / afiliación) con Falabella. |
| **Conclusión** | Conector `falabella_pe` en estado **UNAVAILABLE**. Implementa la interfaz y lanza `ProviderUnavailableError`. |

## 4. Sodimac Perú

| Campo | Situación |
|---|---|
| **Relación con Falabella** | Desde ago 2022, falabella.com en Perú unifica Falabella, Sodimac, Tottus y Linio en un solo marketplace ([Forbes Chile](https://forbes.cl/negocios/2022-08-16/falabella-com-llego-a-peru-y-busca-posicionarse-como-el-marketplace-lider-de-sudamerica/), [La República](https://larepublica.pe/economia/2022/08/16/estrenan-marketplace-que-unifica-a-saga-falabella-totttus-sodimac-y-linio-falabellacom)). sodimac.com.pe sigue existiendo como sitio propio. |
| **API** | No encontré API pública de catálogo de Sodimac. Los vendedores externos operan vía Falabella Seller Center. |
| **Conclusión** | Conector `sodimac_pe` en **UNAVAILABLE**. Si se consigue un acuerdo con Falabella, es probable que cubra también Sodimac (mismo grupo y plataforma). |

## 5. Otras tiendas a evaluar (post-MVP)

| Tienda | Vía a investigar |
|---|---|
| Ripley Perú | Programa de afiliados / marketplace sellers (Mirakl u otro) |
| Plaza Vea / Real Plaza / Promart | Feeds para afiliados; redes de afiliación (Awin, Admitad, etc.) |
| Tiendas en VTEX / Shopify | Algunas exponen catálogo público por diseño de la plataforma, pero **usarlo requiere permiso de la tienda**; solo con acuerdo |
| Redes de afiliación | Suelen dar **feeds de productos autorizados** (CSV/XML) con precio y enlace. Es la vía más realista para sumar tiendas sin scraping |

Para fuentes tipo feed se agrega un segundo tipo de conector, `FeedStoreProvider`, que importa el feed a `ProductOffer` y busca localmente (Postgres). La interfaz `StoreProvider` no cambia.

### 5.1 `FeedStoreProvider` (Fase 10, implementado)

**Qué falta para usarlo**: un feed real y **autorizado**. Hoy no hay ninguno: hay que conseguirlo con la tienda o con una red de afiliados (Awin, Admitad u otra que trabaje en Perú). Con el permiso por escrito, se agrega la tienda a `FEED_STORES` y listo; no hace falta código.

**Formato**: CSV o TSV (el separador se detecta solo: tab, `;` o `,`), UTF-8, con encabezados de Google Merchant Center, que es lo que entregan casi todas las redes:

| Columna | Obligatoria | Uso |
|---|---|---|
| `id` | sí | `externalId` |
| `title` | sí | título |
| `link` | sí | enlace a la tienda (solo http/https) |
| `price` | sí | `799.90 PEN`, `PEN 799.90`, `1.299,90`... Sin moneda se usa la de la tienda |
| `sale_price` | no | si es menor que `price`, pasa a ser el precio y `price` el precio anterior |
| `availability` | no | `in stock`, `out of stock`, `limited availability`... |
| `condition` | no | `new` por defecto |
| `brand`, `gtin`, `mpn`, `item_group_id` | no | matching (GTIN, marca+modelo, catálogo de tienda) |
| `product_type` o `google_product_category` | no | se traduce con `categoryMap` (ruta completa o cualquier nivel) |
| `shipping` | no | `PE:::15.00 PEN`; si falta, `defaultShippingCost` de la tienda |
| `image_link`, `additional_image_link` | no | imágenes |
| `color`, `material`, `size`, `attr_<clave>` | no | atributos (`attr_width_cm` = 120 → ancho 120 cm) |

**Cómo funciona**:
1. `FeedImportService` descarga el feed (tiempo y tamaño máximos), lo valida fila por fila y guarda las ofertas con `ProductCatalogService.upsertOffers` (el mismo camino que el resto de tiendas: matching e historial de precios incluidos).
2. Lo que ya no viene en el feed se marca agotado y deja de salir en las búsquedas.
3. **Protecciones**: si faltan columnas obligatorias, si más de la mitad de las filas son inválidas o si el feed trae menos del 30 % de las ofertas de la vez anterior, **no se aplica nada** y se sigue mostrando la última importación buena (`--force` para aplicarlo igual si el cambio es real).
4. Se importa al arrancar y cada `refreshMinutes` (candado en Redis para que dos instancias no importen a la vez). A mano: `pnpm --filter @asistente-compras/api feed:import [código] [--force]`.
5. `FeedStoreProvider.searchProducts` busca en las ofertas de esa tienda con texto completo de Postgres (sin tildes, por prefijo), filtrando categoría y presupuesto. Si los datos tienen más de 3 × `refreshMinutes`, avisa en `storeStatuses`.
6. El estado de la última importación (filas, importadas, rechazadas con ejemplos, retiradas, error) queda en Redis (`feed:status:<código>`) y lo usa `healthCheck`.

**Configuración** (`FEED_STORES`, JSON): `code`, `name`, `websiteUrl` (https), `url` (https en producción; puede llevar el token del afiliado, nunca se registra en logs), `currency` (PEN), `refreshMinutes` (15–1440, 360 por defecto), `categoryMap`, `defaultShippingCost`. La tienda se crea en la BD en la primera importación con estado `ACTIVE`; si luego un admin la deshabilita, la importación no lo cambia.

## 6. Tareas de verificación al iniciar la Fase 6

1. Registrar app en ML Developers (cuenta de Perú) y anotar scopes disponibles.
2. Script `scripts/probe-mercadolibre.ts` que llame con token de app a: `/sites/MPE`, `/sites/MPE/search?q=armario`, `/products/search?site_id=MPE&q=armario`, `/products/{id}/items`, `/items?ids=`, `/highlights/MPE/...` y guarde código HTTP + latencia.
3. Medir **cobertura real** de `/products/search` para 10 búsquedas del dominio (armario, escritorio, refrigeradora, laptop, etc.). Si la cobertura en muebles es muy baja, volver a la decisión D1.
4. Leer los términos de uso vigentes de la API de ML y anotar lo relevante en este documento.
5. Contactar a Falabella (comercial / afiliados Perú) preguntando por feed de productos para comparadores.
