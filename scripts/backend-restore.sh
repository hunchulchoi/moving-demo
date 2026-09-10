#!/usr/bin/env bash
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL is required}"
backup_file="${1:?usage: backend-restore.sh /path/to/backup.dump}"
restore_bin="${PG_RESTORE_BIN:-pg_restore}"
mc_bin="${MC_BIN:-mc}"
: "${OBJECT_BACKUP_TARGET:?OBJECT_BACKUP_TARGET is required}"
: "${S3_ENDPOINT:?S3_ENDPOINT is required}"
: "${S3_BUCKET:?S3_BUCKET is required}"
: "${S3_ACCESS_KEY_ID:?S3_ACCESS_KEY_ID is required}"
: "${S3_SECRET_ACCESS_KEY:?S3_SECRET_ACCESS_KEY is required}"

test -f "$backup_file"
if test -f "${backup_file}.sha256"; then
  (cd "$(dirname "$backup_file")" && sha256sum -c "$(basename "$backup_file").sha256")
fi
"$restore_bin" --clean --if-exists --no-owner --dbname "$DATABASE_URL" "$backup_file"
name="$(basename "$backup_file" .dump)"
mc_config_dir="$(mktemp -d)"
trap 'rm -rf "$mc_config_dir"' EXIT
"$mc_bin" --config-dir "$mc_config_dir" alias set moving-source "$S3_ENDPOINT" "$S3_ACCESS_KEY_ID" "$S3_SECRET_ACCESS_KEY"
"$mc_bin" --config-dir "$mc_config_dir" mirror --overwrite "${OBJECT_BACKUP_TARGET%/}/${name}" "moving-source/${S3_BUCKET}"
