#!/usr/bin/env bash
# AUD-CONT-01: backup de la base real (MariaDB en el contenedor docker-compose). Vuelca
# TODO el esquema + datos con mysqldump (--single-transaction: no bloquea escrituras mientras
# corre) a un archivo fechado en backups/ (gitignoreado -- un backup no se versiona en git).
# Retencion: se quedan los ultimos N (default 14) para que la carpeta no crezca sin techo
# (performance-hardening: TTL-clean growth).
set -euo pipefail

DB_CONTAINER="${DB_CONTAINER:-yujin-kikan-db}"
DB_NAME="${DB_NAME:-yujin_kikan}"
DB_ROOT_PASSWORD="${DB_ROOT_PASSWORD:?set DB_ROOT_PASSWORD in the environment}"
BACKUP_DIR="${BACKUP_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)/backups}"
RETENTION="${RETENTION:-14}"

mkdir -p "$BACKUP_DIR"

if ! docker ps --format '{{.Names}}' | grep -qx "$DB_CONTAINER"; then
  echo "[backup] El contenedor $DB_CONTAINER no esta corriendo. Levantelo con: docker compose up -d" >&2
  exit 1
fi

STAMP="$(date +%Y%m%d_%H%M%S)"
OUT="$BACKUP_DIR/${DB_NAME}_${STAMP}.sql.gz"

echo "[backup] Volcando $DB_NAME desde $DB_CONTAINER -> $OUT"
docker exec "$DB_CONTAINER" mysqldump -uroot -p"$DB_ROOT_PASSWORD" \
  --single-transaction --routines --triggers --add-drop-table "$DB_NAME" \
  | gzip > "$OUT"

SIZE=$(du -h "$OUT" | cut -f1)
echo "[backup] Listo: $OUT ($SIZE)"

# Retencion: borra los backups mas viejos que excedan RETENTION.
COUNT=$(ls -1 "$BACKUP_DIR"/${DB_NAME}_*.sql.gz 2>/dev/null | wc -l)
if [ "$COUNT" -gt "$RETENTION" ]; then
  TO_DELETE=$((COUNT - RETENTION))
  ls -1t "$BACKUP_DIR"/${DB_NAME}_*.sql.gz | tail -n "$TO_DELETE" | while read -r f; do
    echo "[backup] Retencion: borrando $f"
    rm -f "$f"
  done
fi
