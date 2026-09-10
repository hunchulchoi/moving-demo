#!/usr/bin/env bash
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL is required}"
backup_dir="${BACKUP_DIR:?BACKUP_DIR is required}"
dump_bin="${PG_DUMP_BIN:-pg_dump}"
timestamp="${BACKUP_TIMESTAMP:-$(date -u +%Y%m%dT%H%M%SZ)}"
name="moving-${timestamp}"
umask 077
mkdir -p "$backup_dir"

"$dump_bin" --format=custom --no-owner --file "$backup_dir/${name}.dump" "$DATABASE_URL"
(cd "$backup_dir" && sha256sum "${name}.dump" > "${name}.dump.sha256")
printf '{"createdAt":"%s","databaseDump":"%s.dump","checksum":"%s.dump.sha256"}\n' "$timestamp" "$name" "$name" > "$backup_dir/${name}.json"
