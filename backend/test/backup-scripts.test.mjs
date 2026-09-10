import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const root = resolve(import.meta.dirname, '../..');

test('creates a checksummed logical database backup and restores its exact file', () => {
  const directory = mkdtempSync(resolve(tmpdir(), 'moving-backup-')); const log = resolve(directory, 'calls.log');
  const dump = resolve(directory, 'fake-pg-dump.sh'); const restore = resolve(directory, 'fake-pg-restore.sh'); const mc = resolve(directory, 'fake-mc.sh');
  writeFileSync(dump, '#!/bin/sh\nfor arg; do if [ "$previous" = "--file" ]; then file="$arg"; fi; previous="$arg"; done\nprintf fixture > "$file"\nprintf "%s\\n" "$@" >> "$CALL_LOG"\n');
  writeFileSync(restore, '#!/bin/sh\nprintf "%s\\n" "$@" >> "$CALL_LOG"\n'); chmodSync(dump, 0o755); chmodSync(restore, 0o755);
  writeFileSync(mc, '#!/bin/sh\nprintf "mc %s\\n" "$*" >> "$CALL_LOG"\n'); chmodSync(mc, 0o755);
  const env = { ...process.env, DATABASE_URL: 'postgres://example.test/moving', BACKUP_DIR: directory, PG_DUMP_BIN: dump, PG_RESTORE_BIN: restore, MC_BIN: mc, CALL_LOG: log, BACKUP_TIMESTAMP: '20261001T010203Z', S3_ENDPOINT: 'http://minio.test:9000', S3_BUCKET: 'moving-private', S3_ACCESS_KEY_ID: 'key', S3_SECRET_ACCESS_KEY: 'secret', OBJECT_BACKUP_TARGET: 'archive/moving' };
  const backup = spawnSync('bash', [resolve(root, 'scripts/backend-backup.sh')], { env, encoding: 'utf8' }); assert.equal(backup.status, 0, backup.stderr);
  const backupFile = resolve(directory, 'moving-20261001T010203Z.dump'); const manifest = JSON.parse(readFileSync(resolve(directory, 'moving-20261001T010203Z.json'), 'utf8')); assert.equal(manifest.databaseDump, 'moving-20261001T010203Z.dump'); assert.equal(manifest.objectBackup, 'archive/moving/moving-20261001T010203Z'); assert.match(readFileSync(`${backupFile}.sha256`, 'utf8'), /^[a-f0-9]{64}  moving-20261001T010203Z\.dump/);
  const restoreResult = spawnSync('bash', [resolve(root, 'scripts/backend-restore.sh'), backupFile], { env, encoding: 'utf8' }); assert.equal(restoreResult.status, 0, restoreResult.stderr); const calls=readFileSync(log, 'utf8'); assert.match(calls, /--clean/); assert.match(calls, /moving-20261001T010203Z\.dump/); assert.match(calls, /mc .*mirror --overwrite moving-source\/moving-private archive\/moving\/moving-20261001T010203Z/); assert.match(calls, /mc .*mirror --overwrite archive\/moving\/moving-20261001T010203Z moving-source\/moving-private/);
});
