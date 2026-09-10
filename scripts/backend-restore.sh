#!/usr/bin/env bash
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL is required}"
backup_file="${1:?usage: backend-restore.sh /path/to/backup.dump}"
restore_bin="${PG_RESTORE_BIN:-pg_restore}"

test -f "$backup_file"
if test -f "${backup_file}.sha256"; then
  (cd "$(dirname "$backup_file")" && sha256sum -c "$(basename "$backup_file").sha256")
fi
"$restore_bin" --clean --if-exists --no-owner --dbname "$DATABASE_URL" "$backup_file"
