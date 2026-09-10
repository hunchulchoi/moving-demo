#!/usr/bin/env bash
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL is required}"
backup_dir="${BACKUP_DIR:?BACKUP_DIR is required}"
dump_bin="${PG_DUMP_BIN:-pg_dump}"
mc_bin="${MC_BIN:-mc}"
timestamp="${BACKUP_TIMESTAMP:-$(date -u +%Y%m%dT%H%M%SZ)}"
name="moving-${timestamp}"
: "${OBJECT_BACKUP_TARGET:?OBJECT_BACKUP_TARGET is required}"
: "${S3_ENDPOINT:?S3_ENDPOINT is required}"
: "${S3_BUCKET:?S3_BUCKET is required}"
: "${S3_ACCESS_KEY_ID:?S3_ACCESS_KEY_ID is required}"
: "${S3_SECRET_ACCESS_KEY:?S3_SECRET_ACCESS_KEY is required}"
umask 077
mkdir -p "$backup_dir"
mc_config_dir="$(mktemp -d)"
trap 'rm -rf "$mc_config_dir"' EXIT
"$mc_bin" --config-dir "$mc_config_dir" alias set moving-source "$S3_ENDPOINT" "$S3_ACCESS_KEY_ID" "$S3_SECRET_ACCESS_KEY"

"$dump_bin" --format=custom --no-owner --file "$backup_dir/${name}.dump" "$DATABASE_URL"
(cd "$backup_dir" && sha256sum "${name}.dump" > "${name}.dump.sha256")
object_backup="${OBJECT_BACKUP_TARGET%/}/${name}"
"$mc_bin" --config-dir "$mc_config_dir" mirror --overwrite "moving-source/${S3_BUCKET}" "$object_backup"
printf '{"createdAt":"%s","databaseDump":"%s.dump","checksum":"%s.dump.sha256","objectBackup":"%s"}\n' "$timestamp" "$name" "$name" "$object_backup" > "$backup_dir/${name}.json"
