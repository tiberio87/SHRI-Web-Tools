#!/bin/sh
set -e

# Avviato con "user:" in Compose: i permessi sono già quelli scelti.
if [ "$(id -u)" != "0" ]; then
  exec "$@"
fi

PUID="${PUID:-1000}"
PGID="${PGID:-1000}"
DATA_DIR="${SHRI_DATA_DIR:-/data}"

# Solo la cartella dati cambia proprietario: i media non si toccano mai.
# I file della versione Electron potevano appartenere a un altro utente.
mkdir -p "$DATA_DIR"
find "$DATA_DIR" \( ! -uid "$PUID" -o ! -gid "$PGID" \) -exec chown -h "$PUID:$PGID" {} +

exec gosu "$PUID:$PGID" "$@"
