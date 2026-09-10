# Backend deployment and recovery

`docker-compose.backend.yml` runs the API as `moving-api`. It expects `.env` to contain `DATABASE_URL`, `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, and `S3_SECRET_ACCESS_KEY`. The PostgreSQL and MinIO endpoints remain internal to their network; no database or object-storage port is published by this compose file.

Deploy with `docker compose -f docker-compose.backend.yml up -d --build`. The existing `traefik_default` network exposes only the HTTPS API router. Set `MOVING_API_HOST` before deployment when the default host is not appropriate.

Check service state with `docker compose -f docker-compose.backend.yml ps`, `curl -fsS https://$MOVING_API_HOST/health`, and `curl -fsS https://$MOVING_API_HOST/ready`. The first is a liveness probe; the second verifies PostgreSQL connectivity. Inspect failures with `docker compose -f docker-compose.backend.yml logs --tail=200 moving-api`. A failed readiness check means the process cannot serve dependent requests; verify database connectivity, then MinIO endpoint and credentials, before replacing the container.

For rollback, deploy the previous immutable image or git revision with the same command, then confirm `/health`, `/ready`, an authenticated session request, and a signed attachment upload request. Migrations run at process startup, so deploy only backward-compatible migrations and restore PostgreSQL from the verified backup before rolling back code that cannot read a newer schema.

Create a database-and-object backup with `BACKUP_DIR=/secure/backups OBJECT_BACKUP_TARGET=archive/moving DATABASE_URL="$DATABASE_URL" scripts/backend-backup.sh`. It writes a custom-format dump, SHA-256 sidecar, and restrictive manifest, then uses `mc mirror` to copy the private MinIO bucket to `OBJECT_BACKUP_TARGET/moving-<timestamp>`. It requires `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, and an installed MinIO Client (`mc`).

Restore only into an isolated or approved recovery database with `DATABASE_URL="$RECOVERY_DATABASE_URL" OBJECT_BACKUP_TARGET=archive/moving scripts/backend-restore.sh /secure/backups/moving-<timestamp>.dump`. The script verifies the dump checksum, restores PostgreSQL with `pg_restore --clean`, then mirrors the matching object backup into the private bucket. This restores attachment metadata and private photos from the same timestamp.
