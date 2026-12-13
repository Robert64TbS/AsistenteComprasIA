# AI Shopping Assistant: visión general del proyecto

> Estado: **Fase 0 (borrador para aprobación)** · Última actualización: 2026-12-10

## 1. Qué es

Plataforma para encontrar y comparar productos de tiendas online peruanas mediante dos puertas de entrada que comparten **un único motor de búsqueda y un único catálogo**:

1. **Asistente conversacional**: entiende una necesidad ("necesito un armario para mi habitación"), pregunta solo lo relevante para esa categoría y, cuando tiene suficiente información, produce un `ProductSearchQuery` validado.
2. **Catálogo visual**: buscador, filtros, ordenamiento, paginación y comparador.

Principio rector: **la IA interpreta y conversa; los datos comerciales (producto, precio, stock, enlaces) vienen siempre de los conectores**. La IA nunca los genera.

## 2. Análisis de requisitos

### 2.1 Requisitos funcionales (agrupados)

| Área | Requisito | Prioridad MVP |
|---|---|---|
| Conversación | Entender la intención y la categoría del producto | Must |
| Conversación | Preguntas progresivas según la categoría (no un formulario fijo) | Must |
| Conversación | Generar `ProductSearchQuery` validado | Must |
| Conversación | Modificar preferencias en medio de la conversación | Must |
| Conversación | Historial persistente | Must |
| Búsqueda | Interfaz común `StoreProvider` | Must |
| Búsqueda | Consultas paralelas, timeouts, fallos parciales | Must |
| Búsqueda | Conector Mercado Libre Perú | Must (con riesgo, ver §5) |
| Búsqueda | Conectores Falabella / Sodimac | Preparados, **sin implementación** hasta tener acceso autorizado |
| Catálogo | Búsqueda, filtros, orden, paginación | Must |
| Normalización | Modelo común de oferta con fuente y fecha | Must |
| Normalización | Distinguir idéntico / equivalente / alternativo | Should (idéntico por GTIN en MVP, resto después) |
| Comparador | Tabla comparativa con fuente y fecha por dato | Must |
| Comparador | "Mejor alternativa según preferencias" | Should |
| Usuarios | Registro y login | Must (el chat lo exige, D3) |
| Usuarios | Favoritos | Should |
| Historial de precios | Registro de cambios de precio | Should (se graba desde el MVP, la UI va después) |
| Notificaciones | Alertas de bajada de precio | Could (post-MVP) |
| Recomendaciones | Sugerencias personalizadas | Could (post-MVP) |

### 2.2 Requisitos no funcionales

- **Modularidad**: añadir una tienda o un proveedor de IA = añadir una clase y registrarla, sin tocar el resto.
- **Resiliencia**: si una tienda falla, las demás responden. La conversación no se bloquea por tareas pesadas.
- **Trazabilidad**: cada dato comercial muestra tienda de origen y fecha de consulta.
- **Coste de IA controlado**: límites de tokens por petición y presupuesto por usuario/día.
- **Seguridad**: claves solo en backend, validación de entradas, rate limiting, auth JWT.
- **Calidad**: tipado estricto, tests unitarios, integración y e2e en cada fase.

## 3. Alcance del MVP

### Dentro

- Backend NestJS modular con: Auth, Users, AI Providers, AI Assistant, Conversations, Product Search, Product Catalog, Stores, Integrations, Price Comparison, Favorites, Price History (solo escritura).
- Proveedores de IA: OpenAI y Anthropic, seleccionables por `AI_PROVIDER`.
- **Un conector real**: Mercado Libre Perú (con la estrategia de endpoints de §5).
- Conectores Falabella y Sodimac registrados como `UNAVAILABLE` con su ficha de investigación.
- Un **conector demo** (`DemoStoreProvider`) con datos de fixture claramente marcados, solo activable en `NODE_ENV=development` o con `ENABLE_DEMO_STORE=true`, para poder desarrollar el frontend y el comparador aunque Mercado Libre bloquee la búsqueda. Nunca se muestra mezclado con datos reales sin etiqueta "DEMO".
- Frontend: home, chat, catálogo, comparador, favoritos, login.
- Docker Compose (api, web, postgres, redis).

### Fuera (post-MVP)

- Notificaciones y alertas de precio.
- Recomendaciones personalizadas.
- Matching de productos equivalentes/alternativos asistido por IA.
- Gráficos de historial de precios.
- Integraciones adicionales (dependen de acuerdos comerciales).
- Despliegue productivo con observabilidad completa.

## 4. Actores y casos de uso principales

| Actor | Caso de uso |
|---|---|
| Visitante anónimo | Buscar en el catálogo y comparar (el chat pide iniciar sesión, D3) |
| Usuario registrado | Todo lo anterior + conversar con el asistente, historial de conversaciones, favoritos, (futuro) alertas |
| Admin | Activar/desactivar tiendas, ver consumo de IA, ver estado de los conectores |

Flujo clave (chat):

1. Usuario: "Necesito un armario para mi habitación".
2. Asistente detecta la categoría `muebles/armarios` y su esquema de criterios relevantes (presupuesto, ancho máximo, material, color, número de puertas).
3. Pregunta 1 o 2 cosas a la vez, no todo de golpe. Si el usuario dice "no sé" o "da igual", lo marca como no restringido.
4. Cuando hay criterios suficientes (o el usuario pide "búscame ya"), llama a la herramienta `search_products` con un `ProductSearchQuery` validado.
5. El motor consulta las tiendas en paralelo, normaliza y devuelve ofertas con IDs.
6. El asistente resume y referencia ofertas **por ID**; el frontend pinta las tarjetas con los datos de la BD, no con texto de la IA.
7. "Mejor que sea blanco y hasta 600 soles" → actualiza criterios y vuelve a buscar.

## 5. Hallazgo crítico de la investigación (resumen)

Detalle y fuentes en [INTEGRATIONS.md](./INTEGRATIONS.md).

- **Mercado Libre**: desde 2026 hay múltiples reportes independientes de que el endpoint de búsqueda pública `GET /sites/{SITE_ID}/search` devuelve **403** para aplicaciones comunes, con o sin token. Los mismos reportes indican que `/products/search` (catálogo) y `/products/{id}/items` siguen respondiendo con token de aplicación. Esto **cambia el diseño del conector**: la búsqueda irá por catálogo de productos, no por publicaciones libres, y cubrirá menos resultados (solo productos catalogados).
- **Falabella / Sodimac**: no hay API pública de consulta de catálogo para terceros. La API oficial (Falabella Seller Center) es para que **un vendedor gestione sus propios productos y pedidos**. El programa de afiliados "Creators F" da enlaces rastreados, no un feed de datos. Conectores quedan preparados pero deshabilitados.

**Consecuencia para el producto**: el valor del MVP con una sola fuente real es limitado como "comparador entre tiendas". Lo honesto es posicionar el MVP como *asistente + comparador sobre Mercado Libre Perú*, con la arquitectura lista para sumar tiendas cuando haya un canal autorizado. Ver la decisión D1 en [ARCHITECTURE.md](./ARCHITECTURE.md#decisiones-pendientes-de-aprobación).

## 6. Documentos

| Documento | Contenido |
|---|---|
| [ARCHITECTURE.md](./ARCHITECTURE.md) | Arquitectura, módulos, dependencias, flujos, decisiones |
| [DATABASE_DESIGN.md](./DATABASE_DESIGN.md) | Entidades, relaciones y schema Prisma |
| [AI_ARCHITECTURE.md](./AI_ARCHITECTURE.md) | Capa de IA, tools, validación, costes |
| [INTEGRATIONS.md](./INTEGRATIONS.md) | Investigación de tiendas con fuentes |
| [ROADMAP.md](./ROADMAP.md) | Fases, entregables y criterios de aceptación |
| [DEVELOPMENT_GUIDELINES.md](./DEVELOPMENT_GUIDELINES.md) | Convenciones, testing, seguridad |
