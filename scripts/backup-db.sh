#!/usr/bin/env sh
# Respaldo de PostgreSQL de producción (Fase 12, docs/DEPLOYMENT.md §6).
#
#   DATABASE_URL=postgresql://... BACKUP_DIR=/var/backups/asistente ./scripts/backup-db.sh
#
# Con docker-compose.prod.yml, desde el servidor (usa el pg_dump del contenedor):
#   BACKUP_COMPOSE=1 ./scripts/backup-db.sh
#
# Formato custom de pg_dump (comprimido, se restaura con pg_restore). Borra los respaldos con
# más de BACKUP_RETENTION_DAYS días. Copia la carpeta fuera del servidor: un respaldo en el
# mismo disco no sirve si el disco se pierde.
set -eu

BACKUP_DIR="${BACKUP_DIR:-./backups}"
BACKUP_RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
FILE="$BACKUP_DIR/asistente-$STAMP.dump"

mkdir -p "$BACKUP_DIR"
umask 077

if [ "${BACKUP_COMPOSE:-0}" = "1" ]; then
  COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.prod.yml}"
  docker compose -f "$COMPOSE_FILE" exec -T postgres \
    sh -c 'pg_dump --format=custom --no-owner -U "$POSTGRES_USER" -d "$POSTGRES_DB"' > "$FILE.tmp"
else
  : "${DATABASE_URL:?Define DATABASE_URL o usa BACKUP_COMPOSE=1}"
  pg_dump --format=custom --no-owner --dbname="$DATABASE_URL" > "$FILE.tmp"
fi

# Un archivo a medias nunca queda con el nombre final.
mv "$FILE.tmp" "$FILE"
# Comprueba que el archivo se puede leer (lista su contenido sin restaurar).
pg_restore --list "$FILE" > /dev/null 2>&1 || {
  if [ "${BACKUP_COMPOSE:-0}" = "1" ]; then
    docker compose -f "${COMPOSE_FILE}" exec -T postgres pg_restore --list < "$FILE" > /dev/null
  else
    echo "El respaldo $FILE no se puede leer" >&2
    exit 1
  fi
}

find "$BACKUP_DIR" -name 'asistente-*.dump' -type f -mtime +"$BACKUP_RETENTION_DAYS" -delete
echo "Respaldo listo: $FILE ($(du -h "$FILE" | cut -f1))"
