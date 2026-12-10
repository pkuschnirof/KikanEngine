#!/usr/bin/env bash
# AUD-CONT-01: restore de un backup (ver backup.sh). Por default restaura contra una base
# NUEVA (sufijo _restore_test) para poder probar un dump sin tocar la base real -- pasar
# --target-real pisa la base real de punta a punta (accion destructiva, exige --yes ademas).
set -euo pipefail

DB_CONTAINER="${DB_CONTAINER:-yujin-kikan-db}"
DB_NAME="${DB_NAME:-yujin_kikan}"
DB_ROOT_PASSWORD="${DB_ROOT_PASSWORD:?set DB_ROOT_PASSWORD in the environment}"
BACKUP_DIR="${BACKUP_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)/backups}"

FILE=""
TARGET_REAL=0
CONFIRMED=0
for arg in "$@"; do
  case "$arg" in
    --target-real) TARGET_REAL=1 ;;
    --yes) CONFIRMED=1 ;;
    *) FILE="$arg" ;;
  esac
done

if [ -z "$FILE" ]; then
  FILE=$(ls -1t "$BACKUP_DIR"/${DB_NAME}_*.sql.gz 2>/dev/null | head -n 1)
  if [ -z "$FILE" ]; then
    echo "[restore] No hay backups en $BACKUP_DIR. Corra backup.sh primero o pase un archivo." >&2
    exit 1
  fi
  echo "[restore] Sin archivo indicado: uso el mas reciente -> $FILE"
fi

if [ ! -f "$FILE" ]; then
  echo "[restore] No existe el archivo: $FILE" >&2
  exit 1
fi

if ! docker ps --format '{{.Names}}' | grep -qx "$DB_CONTAINER"; then
  echo "[restore] El contenedor $DB_CONTAINER no esta corriendo." >&2
  exit 1
fi

TARGET_DB="$DB_NAME"
if [ "$TARGET_REAL" -eq 1 ]; then
  if [ "$CONFIRMED" -ne 1 ]; then
    echo "[restore] Vas a PISAR la base real '$DB_NAME'. Confirmalo con --yes explicitamente." >&2
    exit 1
  fi
else
  TARGET_DB="${DB_NAME}_restore_test"
  echo "[restore] Modo seguro: restaurando a una base de prueba ('$TARGET_DB'), la real no se toca."
fi

docker exec -i "$DB_CONTAINER" mysql -uroot -p"$DB_ROOT_PASSWORD" -e "DROP DATABASE IF EXISTS \`$TARGET_DB\`; CREATE DATABASE \`$TARGET_DB\`;"
echo "[restore] Cargando $FILE en $TARGET_DB..."
gunzip -c "$FILE" | docker exec -i "$DB_CONTAINER" mysql -uroot -p"$DB_ROOT_PASSWORD" "$TARGET_DB"
echo "[restore] Listo. Tablas restauradas:"
docker exec "$DB_CONTAINER" mysql -uroot -p"$DB_ROOT_PASSWORD" -e "SHOW TABLES;" "$TARGET_DB"

if [ "$TARGET_REAL" -ne 1 ]; then
  echo "[restore] Modo seguro: para limpiar la base de prueba corra:"
  echo "  docker exec $DB_CONTAINER mysql -uroot -p$DB_ROOT_PASSWORD -e \"DROP DATABASE \\\`$TARGET_DB\\\`;\""
fi
