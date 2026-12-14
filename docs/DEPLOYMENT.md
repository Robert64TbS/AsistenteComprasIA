# Despliegue a producción

> Fase 12. Guía para poner AsistenteComprasIA en un servidor propio con Docker. **Nada de esto
> se ejecutó contra un servidor real**: las imágenes Docker no se pudieron construir en el
> entorno donde se escribió (no había demonio de Docker). Lo que sí se probó está en
> [DECISIONES_Y_AVANCE.md](DECISIONES_Y_AVANCE.md#fase-12-producción).

## 1. Qué se despliega

```
Internet ──https──> proxy TLS (Caddy / balanceador / Cloudflare)
                         │ http, 127.0.0.1:8080
                         ▼
                  web (nginx) ── /api/*, /health ──> api (NestJS, :3000)
                  sirve el build de Vite                │
                                                        ├──> postgres (16)
                                                        └──> redis (7, con contraseña y AOF)
          migrate (one-shot): `prisma migrate deploy` antes de arrancar la API
```

| Archivo | Para qué |
|---|---|
| `docker/api.Dockerfile` | API multi-stage. Etapa `build` (compila; también corre migraciones) y `runtime` (solo `dist` y dependencias de producción, usuario sin root, `HEALTHCHECK` a `/health`) |
| `docker/web.Dockerfile` + `docker/nginx.conf` | Build de Vite servido por nginx, que además reenvía `/api` a la API (mismo origen: la cookie de refresh no necesita CORS) |
| `docker-compose.prod.yml` | Los cinco servicios. Solo la web publica un puerto, y por defecto solo en `127.0.0.1` |
| `.env.production.example` | Plantilla de variables. La copia real (`.env.production`) vive solo en el servidor |
| `scripts/backup-db.sh` | Respaldo de PostgreSQL con retención |
| `scripts/load-test.mjs` | Prueba de carga sin dependencias |

Un servidor de 2 vCPU y 4 GB alcanza para empezar (la imagen de la API pesa unos 600 MB porque
lleva los SDK de IA y el cliente de Prisma; en memoria la API usa poco).

## 2. Primera vez

En el servidor, con Docker y el plugin `compose` instalados:

```bash
git clone https://github.com/Robert64TbS/AsistenteComprasIA.git && cd AsistenteComprasIA
cp .env.production.example .env.production
chmod 600 .env.production
# Completa .env.production (sección 3). Secretos con: openssl rand -hex 32
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
docker compose -f docker-compose.prod.yml --env-file .env.production ps
curl -s http://127.0.0.1:8080/health
```

El orden lo maneja compose: PostgreSQL sano → `migrate` termina bien → API sana → web.

**Seed**: el seed (tiendas y categorías) no corre solo en producción. La primera vez:

```bash
docker compose -f docker-compose.prod.yml --env-file .env.production run --rm migrate \
  pnpm --filter @asistente-compras/api exec prisma db seed
```

Corre desde la imagen `build` porque necesita `tsx` (dependencia de desarrollo). Es idempotente:
se puede repetir sin duplicar nada.

### TLS

nginx escucha en http dentro del servidor; el https lo pone algo delante. La opción más simple es
Caddy en el mismo servidor (saca el certificado de Let's Encrypt solo):

```
# /etc/caddy/Caddyfile
tu-dominio.pe {
  reverse_proxy 127.0.0.1:8080
}
```

Con Caddy delante, `TRUST_PROXY=2` (Caddy + nginx). Si no hay nada delante y publicas nginx
directo (no recomendado, sin https), `TRUST_PROXY=1` y `WEB_PORT=8080`.

## 3. Variables

Todas están en `.env.production.example` con un comentario. Las obligatorias:

| Variable | Nota |
|---|---|
| `PUBLIC_URL` | `https://tu-dominio.pe`. También es `CORS_ORIGIN` de la API |
| `POSTGRES_PASSWORD`, `REDIS_PASSWORD`, `JWT_ACCESS_SECRET` | `openssl rand -hex 32`. En hex para que no traigan `/` ni `@`, que rompen las URLs de conexión |
| `AI_PROVIDER` | `openai` o `anthropic`. `fake` hace fallar el arranque en producción a propósito |
| `OPENAI_API_KEY` + `OPENAI_MODEL` (o las de Anthropic) | Los nombres de modelo los pones tú: el código no fija ninguno |

Si falta una obligatoria o tiene mal formato, compose avisa antes de arrancar (`:?`) y la API no
arranca (valida todo con zod y lista qué variable falla, sin mostrar valores).

Recomendadas antes de abrir al público:

- `AI_PRICING_JSON` con los precios de tus modelos, para que `AiUsage` registre el costo.
- `AI_DAILY_TOKEN_BUDGET_USER` y `AI_DAILY_TOKEN_BUDGET_GLOBAL` según lo que quieras gastar.
- `ML_CLIENT_ID` y `ML_CLIENT_SECRET` (sin ellas Mercado Libre sale como "no configurada").

## 4. Actualizar

```bash
git pull
IMAGE_TAG=$(git rev-parse --short HEAD) \
  docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
```

Las migraciones corren solas antes de la API nueva. Etiquetar con el commit deja la imagen
anterior disponible para volver atrás.

### Volver atrás

```bash
IMAGE_TAG=<commit-anterior> docker compose -f docker-compose.prod.yml --env-file .env.production up -d --no-build api web
```

Ojo: esto no deshace migraciones. Las migraciones de este proyecto solo agregan tablas y
columnas, así que la versión anterior sigue funcionando con la base nueva. Si algún día una
migración borra o renombra algo, hay que hacerla en dos pasos (agregar, desplegar, luego quitar).

## 5. Base de datos

- PostgreSQL y Redis no publican puertos: solo se alcanzan desde la red interna de compose.
- Para entrar a la base: `docker compose -f docker-compose.prod.yml exec postgres psql -U asistente`.
- `DATABASE_POOL_MAX` (por defecto 10) es por proceso. PostgreSQL acepta 100 conexiones por
  defecto, así que alcanza para varias réplicas de la API.

## 6. Respaldos

```bash
# Diario a las 03:00, guarda 14 días. En el crontab del servidor:
0 3 * * * cd /ruta/AsistenteComprasIA && BACKUP_COMPOSE=1 BACKUP_DIR=/var/backups/asistente ./scripts/backup-db.sh >> /var/log/asistente-backup.log 2>&1
```

El script usa el formato custom de `pg_dump`, comprueba que el archivo se pueda leer y borra los
de más de `BACKUP_RETENTION_DAYS` días. **Copia la carpeta fuera del servidor** (rclone a un
bucket, otro servidor): un respaldo en el mismo disco no sirve si se pierde el disco.

Restaurar (en una base vacía; nunca encima de la de producción sin haberla respaldado antes):

```bash
docker compose -f docker-compose.prod.yml exec -T postgres \
  sh -c 'createdb -U "$POSTGRES_USER" asistente_restaurada'
docker compose -f docker-compose.prod.yml exec -T postgres \
  sh -c 'pg_restore --no-owner -U "$POSTGRES_USER" -d asistente_restaurada' < /var/backups/asistente/asistente-AAAAMMDDTHHMMSSZ.dump
```

Prueba una restauración al menos una vez al mes: un respaldo que nunca se restauró no está
probado.

Redis no necesita respaldo: guarda caché, contadores de presupuesto y locks. Si se pierde, la
caché se rehace y los presupuestos del día vuelven a cero.

## 7. Observabilidad

**Logs.** La API escribe JSON (pino) en la salida estándar, con `requestId` en cada línea y los
encabezados `authorization` y `cookie` ocultos. Docker los guarda; para no llenar el disco,
limita su tamaño en `/etc/docker/daemon.json`:

```json
{ "log-driver": "json-file", "log-opts": { "max-size": "20m", "max-file": "5" } }
```

Para logs centralizados, cualquier agente que lea la salida de Docker sirve (Grafana Alloy hacia
Loki, Vector, el agente de tu proveedor). No se eligió uno: depende de dónde despliegues.

**Salud.** `GET /health` responde 200 si PostgreSQL y Redis contestan, 503 si no. Ponlo en un
monitor externo gratuito (UptimeRobot, Better Stack) contra `https://tu-dominio.pe/health`
cada minuto, con aviso por correo o Telegram.

**Gasto de IA.** Cada llamada queda en la tabla `AiUsage`. Consulta del día:

```sql
SELECT purpose, count(*) AS llamadas, sum("inputTokens") AS entrada,
       sum("outputTokens") AS salida, round(sum("costUsd")::numeric, 4) AS usd
FROM "AiUsage"
WHERE "createdAt" >= date_trunc('day', now())
GROUP BY purpose ORDER BY usd DESC NULLS LAST;
```

Pon además un límite de gasto mensual en la consola de OpenAI o Anthropic: es la red de
seguridad si algo falla en el presupuesto propio.

**Qué vigilar en los logs** (nivel `warn` o `error`):

- `Falló la búsqueda en una tienda` repetido para la misma tienda: está caída o cambió su API
  (tras 3 fallos seguidos el circuit breaker la omite 5 minutos).
- `Unable to start a transaction` o timeouts de Prisma: el pool de conexiones no alcanza.
- Respuestas 429 en masa desde una sola IP: alguien abusando (el límite ya lo frena).

No hay métricas tipo Prometheus todavía: con un servidor, los logs y `/health` bastan. Si se
escala a varias réplicas, el siguiente paso es `@willsoto/nestjs-prometheus` y un Grafana.

## 8. Prueba de carga

```bash
node scripts/load-test.mjs --url https://tu-dominio.pe --users 20 --seconds 30
```

Mezcla `/health`, tiendas, categorías y búsqueda. Reporta latencias p50/p95/p99 por ruta y separa
las respuestas 429 (límite por IP) de los errores. Desde una sola máquina vas a ver muchos 429:
es el límite haciendo su trabajo (100 peticiones por minuto por IP y ruta; 30 para búsqueda).

`--spoof-ip` manda una IP distinta por usuario virtual para medir capacidad sin que el límite
corte la prueba. Solo funciona con `TRUST_PROXY` ≥ 1 y solo contra tu propio servidor.

## 9. Revisión de seguridad (Fase 12)

| Punto | Estado |
|---|---|
| Dependencias | `pnpm audit --prod`: 1 alta en `effect` (ReDoS, llega por el CLI de Prisma). Parchada con un override en `pnpm-workspace.yaml`. Después: 0 conocidas |
| Secretos | Solo en `.env.production` del servidor (ignorado por git y por el build de Docker). El bundle de la web no lleva ninguna clave (verificado en la Fase 9). Los logs ocultan `authorization` y `cookie` |
| Contenedores | La API corre como usuario `node`, no root. PostgreSQL y Redis sin puertos publicados; Redis con contraseña |
| HTTP | helmet en la API; CSP, `X-Frame-Options`, `nosniff` y `Referrer-Policy` en nginx. CORS limitado a `PUBLIC_URL` con credenciales |
| Sesión | Refresh token opaco en cookie `httpOnly`, `Secure` en producción, `SameSite=Lax`, limitada a `/api/v1/auth`; reutilizar uno revoca la familia |
| Abuso | Límite por IP (global 100/min, búsqueda 30/min, auth 10/min) con IP real gracias a `TRUST_PROXY`. Presupuesto diario de tokens por usuario y global |
| IA | `AI_PROVIDER=fake` prohibido en producción. El guard de grounding impide que el chat invente precios |
| Feeds | Solo https en producción, tamaño máximo y timeout |

Pendiente, para cuando haya usuarios reales: política de privacidad y términos (el chat guarda
conversaciones), y un proceso para borrar la cuenta de un usuario que lo pida.
