# Diseño de base de datos

> Estado: **Fase 0 (borrador para aprobación)** · PostgreSQL 16 + Prisma · 2026-12-10

## 1. Ideas clave

1. **Producto ≠ Oferta.** `Product` es la cosa genérica ("IKEA PAX 100x58x236 blanco"); `ProductOffer` es una publicación concreta de una tienda, con precio, stock y URL. Un producto puede tener 0..N ofertas.
2. **Los hechos comerciales viven en la oferta**, con su fuente (`storeId`) y su fecha (`fetchedAt`). Por eso `ProductAttribute` cuelga de la oferta: el comparador puede decir "dato de Mercado Libre, consultado el 10/12 15:02".
3. **El producto canónico es opcional.** Una oferta se guarda aunque no sepamos a qué producto canónico pertenece (`productId` nullable). Solo se vincula cuando hay evidencia fuerte (GTIN/EAN, MPN+marca, o el ID de catálogo de la tienda). **Nunca por nombre.**
4. **Idéntico / equivalente / alternativo**:
   - *Idéntico* = mismas ofertas apuntan al mismo `ProductVariant` (misma marca, modelo y variante; idealmente mismo GTIN).
   - *Equivalente* y *alternativo* = relación explícita `ProductRelation` entre productos, con método y confianza.
5. **Variantes no se mezclan.** Color/talla/medida distintos = `ProductVariant` distinto. Una oferta apunta a la variante si se conoce.
6. **Historial solo con cambios.** `PriceHistory` inserta fila cuando cambia precio, precio original o disponibilidad, no en cada consulta.

## 2. Diagrama entidad-relación

```mermaid
erDiagram
  User ||--o{ RefreshToken : tiene
  User ||--o{ Conversation : inicia
  User ||--o{ Favorite : guarda
  User ||--o{ AiUsage : consume
  Conversation ||--o{ Message : contiene
  Conversation ||--o{ SearchQuery : genera
  Store ||--o{ ProductOffer : publica
  Category ||--o{ Product : clasifica
  Category ||--o{ Category : hijas
  Product ||--o{ ProductVariant : tiene
  Product ||--o{ ProductOffer : "vendido como"
  ProductVariant ||--o{ ProductOffer : "vendido como"
  Product ||--o{ ProductRelation : "origen"
  Product ||--o{ ProductRelation : "destino"
  ProductOffer ||--o{ ProductAttribute : describe
  ProductOffer ||--o{ PriceHistory : registra
  ProductOffer ||--o{ SearchResult : aparece
  ProductOffer ||--o{ Favorite : "marcada"
  SearchQuery ||--o{ SearchResult : produce
```

## 3. Entidades

| Entidad | Para qué | Notas |
|---|---|---|
| `User` | Cuenta | `passwordHash` con argon2 |
| `RefreshToken` | Rotación de refresh tokens | Se guarda el hash, nunca el token |
| `Conversation` | Hilo de chat | `criteria` = `ProductSearchQuery` parcial vigente (JSONB) |
| `Message` | Turnos | `structured` guarda la salida validada (`AssistantTurn`) o el tool call/result |
| `AiUsage` | Coste y tokens por llamada | Base para presupuestos y panel admin |
| `Store` | Tiendas | `integrationStatus` dice si se consulta o no |
| `Category` | Taxonomía interna | Árbol; las categorías de tienda se mapean a ésta |
| `StoreCategoryMap` | Categoría de tienda → interna | Ej. `MPE1574` → `muebles/armarios` |
| `Product` | Producto canónico | Sin precio |
| `ProductVariant` | Variante (color, medida...) | `gtin` único si existe |
| `ProductOffer` | Publicación de una tienda | Único por `(storeId, externalId)` |
| `ProductAttribute` | Atributo normalizado de una oferta | Clave/valor tipado con unidad |
| `ProductRelation` | Equivalente / alternativo | Par ordenado único |
| `PriceHistory` | Cambios de precio/stock | Solo inserts |
| `SearchQuery` | Búsqueda ejecutada | `criteriaHash` para analítica y caché |
| `SearchResult` | Ranking de una búsqueda | Snapshot del precio al momento |
| `Favorite` | Favoritos | Sobre la oferta (lo que el usuario puede comprar) |
| `PriceAlert` | Alerta de precio (Fase 11) | Única por `(userId, offerId)`; avisa una vez y queda inactiva |
| `Notification` | Aviso dentro de la app (Fase 11) | `readAt` nulo = sin leer |
| `MatchSuggestion` | Propuesta de la IA sobre dos productos (Fase 11) | Par ordenado único; solo se usa si un admin la aprueba |

## 4. Schema Prisma (propuesta)

```prisma
generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

// ───────────── Usuarios y auth ─────────────

enum UserRole {
  USER
  ADMIN
}

model User {
  id           String   @id @default(uuid()) @db.Uuid
  email        String   @unique
  passwordHash String
  name         String?
  role         UserRole @default(USER)
  preferences  Json?    // p. ej. { "district": "Miraflores", "currency": "PEN" }
  createdAt    DateTime @default(now())
  updatedAt    DateTime @updatedAt

  refreshTokens RefreshToken[]
  conversations Conversation[]
  favorites     Favorite[]
  aiUsages      AiUsage[]
  searchQueries SearchQuery[]
}

model RefreshToken {
  id        String    @id @default(uuid()) @db.Uuid
  userId    String    @db.Uuid
  tokenHash String    @unique
  expiresAt DateTime
  revokedAt DateTime?
  createdAt DateTime  @default(now())

  user User @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@index([userId])
}

// ───────────── Conversaciones e IA ─────────────

enum ConversationStatus {
  ACTIVE
  ARCHIVED
}

enum MessageRole {
  USER
  ASSISTANT
  TOOL
}

model Conversation {
  id        String             @id @default(uuid()) @db.Uuid
  userId    String             @db.Uuid // el chat exige login (D3)
  title     String?
  status    ConversationStatus @default(ACTIVE)
  criteria  Json?              // ProductSearchQuery parcial vigente
  createdAt DateTime           @default(now())
  updatedAt DateTime           @updatedAt

  user          User          @relation(fields: [userId], references: [id], onDelete: Cascade)
  messages      Message[]
  searchQueries SearchQuery[]
  aiUsages      AiUsage[]

  @@index([userId, updatedAt])
}

model Message {
  id             String      @id @default(uuid()) @db.Uuid
  conversationId String      @db.Uuid
  role           MessageRole
  content        String      // texto visible
  structured     Json?       // AssistantTurn validado, o tool call / tool result
  toolName       String?
  createdAt      DateTime    @default(now())

  conversation Conversation @relation(fields: [conversationId], references: [id], onDelete: Cascade)

  @@index([conversationId, createdAt])
}

model AiUsage {
  id             String   @id @default(uuid()) @db.Uuid
  userId         String?  @db.Uuid
  conversationId String?  @db.Uuid
  provider       String   // "openai" | "anthropic"
  model          String
  purpose        String   // "chat" | "title" | "extraction"
  inputTokens    Int
  outputTokens   Int
  costUsd        Decimal  @db.Decimal(10, 6)
  latencyMs      Int
  success        Boolean
  createdAt      DateTime @default(now())

  user         User?         @relation(fields: [userId], references: [id], onDelete: SetNull)
  conversation Conversation? @relation(fields: [conversationId], references: [id], onDelete: SetNull)

  @@index([userId, createdAt])
  @@index([createdAt])
}

// ───────────── Tiendas y catálogo ─────────────

enum IntegrationStatus {
  ACTIVE       // se consulta
  DEGRADED     // responde con errores, circuit breaker activo
  PLANNED      // conector preparado, sin acceso autorizado aún
  UNAVAILABLE  // sin mecanismo de acceso permitido
  DISABLED     // apagado manualmente
  DEMO         // fixtures, solo desarrollo
}

model Store {
  id                String            @id @default(uuid()) @db.Uuid
  code              String            @unique // "mercadolibre_pe", "falabella_pe"
  name              String
  country           String            @db.Char(2) // "PE"
  currency          String            @db.Char(3) // "PEN"
  websiteUrl        String
  logoUrl           String?
  integrationStatus IntegrationStatus @default(PLANNED)
  notes             String?           // resumen de INTEGRATIONS.md
  createdAt         DateTime          @default(now())
  updatedAt         DateTime          @updatedAt

  offers        ProductOffer[]
  categoryMaps  StoreCategoryMap[]
}

model Category {
  id       String  @id @default(uuid()) @db.Uuid
  slug     String  @unique // "muebles/armarios"
  name     String
  parentId String? @db.Uuid

  parent   Category?          @relation("CategoryTree", fields: [parentId], references: [id])
  children Category[]         @relation("CategoryTree")
  products Product[]
  storeMaps StoreCategoryMap[]
}

model StoreCategoryMap {
  storeId            String @db.Uuid
  externalCategoryId String
  categoryId         String @db.Uuid

  store    Store    @relation(fields: [storeId], references: [id], onDelete: Cascade)
  category Category @relation(fields: [categoryId], references: [id], onDelete: Cascade)

  @@id([storeId, externalCategoryId])
}

model Product {
  id          String   @id @default(uuid()) @db.Uuid
  name        String
  brand       String?
  model       String?  // MPN / modelo del fabricante, tal como lo da la fuente
  brandKey    String?  // marca normalizada: minúsculas, sin tildes ni espacios extra ("samsung")
  modelKey    String?  // modelo normalizado: minúsculas, sin espacios ni guiones ("rt38k5930s8")
  categoryId  String?  @db.Uuid
  description String?
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt

  category      Category?         @relation(fields: [categoryId], references: [id])
  variants      ProductVariant[]
  offers        ProductOffer[]
  relationsFrom ProductRelation[] @relation("RelationFrom")
  relationsTo   ProductRelation[] @relation("RelationTo")

  @@unique([brandKey, modelKey])
  @@index([categoryId])
}

model ProductVariant {
  id         String   @id @default(uuid()) @db.Uuid
  productId  String   @db.Uuid
  gtin       String?  @unique // EAN/UPC
  label      String   // "Blanco / 100 cm"
  attributes Json     // { "color": "blanco", "width_cm": 100 }
  createdAt  DateTime @default(now())

  product Product        @relation(fields: [productId], references: [id], onDelete: Cascade)
  offers  ProductOffer[]

  @@index([productId])
}

enum Availability {
  IN_STOCK
  LOW_STOCK
  OUT_OF_STOCK
  PREORDER
  UNKNOWN
}

enum ItemCondition {
  NEW
  USED
  REFURBISHED
  UNKNOWN
}

model ProductOffer {
  id                 String        @id @default(uuid()) @db.Uuid
  storeId            String        @db.Uuid
  externalId         String        // ID en la tienda (p. ej. MPE123456)
  externalProductId  String?       // ID de catálogo de la tienda, si existe
  productId          String?       @db.Uuid
  variantId          String?       @db.Uuid
  title              String
  description        String?
  brand              String?
  url                String        // URL original de la tienda
  imageUrl           String?
  images             String[]
  price              Decimal       @db.Decimal(12, 2)
  originalPrice      Decimal?      @db.Decimal(12, 2)
  currency           String        @db.Char(3)
  availability       Availability  @default(UNKNOWN)
  availableQuantity  Int?
  condition          ItemCondition @default(UNKNOWN)
  shippingCost       Decimal?      @db.Decimal(12, 2) // null = desconocido
  freeShipping       Boolean?
  sellerName         String?
  externalCategoryId String?
  rawData            Json?         // respuesta original recortada, para depurar normalización
  fetchedAt          DateTime      // cuándo se consultó en la tienda
  createdAt          DateTime      @default(now())
  updatedAt          DateTime      @updatedAt

  store         Store              @relation(fields: [storeId], references: [id], onDelete: Restrict)
  product       Product?           @relation(fields: [productId], references: [id], onDelete: SetNull)
  variant       ProductVariant?    @relation(fields: [variantId], references: [id], onDelete: SetNull)
  attributes    ProductAttribute[]
  priceHistory  PriceHistory[]
  searchResults SearchResult[]
  favorites     Favorite[]

  @@unique([storeId, externalId])
  @@index([productId])
  @@index([variantId])
  @@index([storeId, price])
  @@index([fetchedAt])
}

model ProductAttribute {
  id          String  @id @default(uuid()) @db.Uuid
  offerId     String  @db.Uuid
  key         String  // clave normalizada: "width_cm", "material", "color"
  label       String  // etiqueta original de la tienda: "Ancho"
  valueText   String?
  valueNumber Decimal? @db.Decimal(14, 4)
  unit        String? // "cm", "kg"

  offer ProductOffer @relation(fields: [offerId], references: [id], onDelete: Cascade)

  @@unique([offerId, key])
  @@index([key, valueNumber])
}

enum RelationType {
  EQUIVALENT   // mismo uso y especificaciones comparables, distinta marca/modelo
  ALTERNATIVE  // resuelve la misma necesidad con diferencias relevantes
}

enum MatchMethod {
  GTIN
  BRAND_MODEL
  STORE_CATALOG_ID
  MANUAL
  AI_SUGGESTED // requiere revisión; nunca se muestra como "idéntico"
  ATTRIBUTE_RULES // Fase 7: equivalente/alternativo por reglas de atributos, nunca "idéntico"
}

model ProductRelation {
  fromProductId String       @db.Uuid
  toProductId   String       @db.Uuid
  type          RelationType
  method        MatchMethod
  confidence    Decimal      @db.Decimal(3, 2) // 0.00 – 1.00
  createdAt     DateTime     @default(now())

  from Product @relation("RelationFrom", fields: [fromProductId], references: [id], onDelete: Cascade)
  to   Product @relation("RelationTo", fields: [toProductId], references: [id], onDelete: Cascade)

  @@id([fromProductId, toProductId])
}

model PriceHistory {
  id            BigInt       @id @default(autoincrement())
  offerId       String       @db.Uuid
  price         Decimal      @db.Decimal(12, 2)
  originalPrice Decimal?     @db.Decimal(12, 2)
  currency      String       @db.Char(3)
  availability  Availability
  recordedAt    DateTime     @default(now())

  offer ProductOffer @relation(fields: [offerId], references: [id], onDelete: Cascade)

  @@index([offerId, recordedAt])
}

// ───────────── Búsquedas y favoritos ─────────────

enum SearchSource {
  CHAT
  CATALOG
}

model SearchQuery {
  id             String       @id @default(uuid()) @db.Uuid
  userId         String?      @db.Uuid
  conversationId String?      @db.Uuid
  source         SearchSource
  text           String?
  criteria       Json         // ProductSearchQuery validado
  criteriaHash   String       // sha1 de criteria normalizado
  storeStatuses  Json         // [{ store, status, latencyMs, error? }]
  totalResults   Int
  createdAt      DateTime     @default(now())

  user         User?          @relation(fields: [userId], references: [id], onDelete: SetNull)
  conversation Conversation?  @relation(fields: [conversationId], references: [id], onDelete: Cascade)
  results      SearchResult[]

  @@index([criteriaHash, createdAt])
  @@index([userId, createdAt])
}

model SearchResult {
  searchQueryId String  @db.Uuid
  offerId       String  @db.Uuid
  rank          Int
  score         Decimal @db.Decimal(6, 4)
  priceAtSearch Decimal @db.Decimal(12, 2)

  searchQuery SearchQuery  @relation(fields: [searchQueryId], references: [id], onDelete: Cascade)
  offer       ProductOffer @relation(fields: [offerId], references: [id], onDelete: Cascade)

  @@id([searchQueryId, offerId])
  @@index([searchQueryId, rank])
}

model Favorite {
  userId       String   @db.Uuid
  offerId      String   @db.Uuid
  priceAtSave  Decimal  @db.Decimal(12, 2)
  createdAt    DateTime @default(now())

  user  User         @relation(fields: [userId], references: [id], onDelete: Cascade)
  offer ProductOffer @relation(fields: [offerId], references: [id], onDelete: Cascade)

  @@id([userId, offerId])
}
```

## 5. Decisiones y por qué

| Decisión | Motivo |
|---|---|
| UUID en casi todo, `BigInt` en `PriceHistory` | UUID evita IDs predecibles en URLs; el historial es una tabla de alto volumen interna |
| `Decimal(12,2)` para dinero | Nunca `Float` para precios |
| `ProductAttribute` cuelga de la oferta | Cada dato tiene fuente y fecha; dos tiendas pueden decir medidas distintas del mismo producto |
| `Product @@unique([brandKey, modelKey])` | Clave natural para *idéntico* sobre columnas normalizadas, para que "Samsung" y "SAMSUNG" sean el mismo producto (aprobado por Roberth el 2026-12-13). `brand` y `model` guardan el texto original para mostrar. La normalización vive en una función pura de `shared` y se testea. En Postgres los NULL no colisionan, así que productos sin modelo no se fusionan por accidente |
| `Favorite` sobre oferta, no producto | El usuario guarda algo que puede comprar; si se vincula a un producto, la UI muestra también otras ofertas |
| `SearchResult.priceAtSearch` | Snapshot para analítica sin depender de que la oferta no haya cambiado |
| `rawData` recortado | Depurar normalización. Se purga a los 30 días con un job, para no crecer sin control |
| `Conversation.criteria` en JSONB | El esquema de criterios varía por categoría; se valida con zod en la app |

## 6. Índices extra (migración SQL manual)

Prisma no los declara de forma nativa:

```sql
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX product_offer_title_trgm ON "ProductOffer" USING gin (title gin_trgm_ops);
CREATE INDEX product_offer_title_fts ON "ProductOffer"
  USING gin (to_tsvector('spanish', title || ' ' || coalesce(brand, '')));
```

## 7. Retención

| Tabla | Política |
|---|---|
| `ProductOffer.rawData` | Se pone a NULL tras 30 días |
| `SearchQuery` / `SearchResult` | 90 días (agregar métricas antes de borrar) |
| `PriceHistory` | Indefinido mientras la oferta exista |
| `AiUsage` | 12 meses |
| `Message` | Mientras exista la conversación; el usuario puede borrarla |

## 8. Pendiente de validar en la Fase 2

- Si `StoreCategoryMap` alcanza o hace falta un mapeo por reglas (palabras clave) para categorías de Mercado Libre muy profundas.
- Si conviene particionar `PriceHistory` por mes (solo si supera ~10 M filas).
