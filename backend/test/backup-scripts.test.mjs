import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const root = resolve(import.meta.dirname, '../..');

test('creates a checksummed logical database backup and restores its exact file', () => {
  const directory = mkdtempSync(resolve(tmpdir(), 'moving-backup-')); const log = resolve(directory, 'calls.log');
  const dump = resolve(directory, 'fake-pg-dump.sh'); const restore = resolve(directory, 'fake-pg-restore.sh');
  writeFileSync(dump, '#!/bin/sh\nfor arg; do if [ "$previous" = "--file" ]; then file="$arg"; fi; previous="$arg"; done\nprintf fixture > "$file"\nprintf "%s\\n" "$@" >> "$CALL_LOG"\n');
  writeFileSync(restore, '#!/bin/sh\nprintf "%s\\n" "$@" >> "$CALL_LOG"\n'); chmodSync(dump, 0o755); chmodSync(restore, 0o755);
  const env = { ...process.env, DATABASE_URL: 'postgres://example.test/moving', BACKUP_DIR: directory, PG_DUMP_BIN: dump, PG_RESTORE_BIN: restore, CALL_LOG: log, BACKUP_TIMESTAMP: '20261001T010203Z' };
  const backup = spawnSync('bash', [resolve(root, 'scripts/backend-backup.sh')], { env, encoding: 'utf8' }); assert.equal(backup.status, 0, backup.stderr);
  const backupFile = resolve(directory, 'moving-20261001T010203Z.dump'); const manifest = JSON.parse(readFileSync(resolve(directory, 'moving-20261001T010203Z.json'), 'utf8')); assert.equal(manifest.databaseDump, 'moving-20261001T010203Z.dump'); assert.match(readFileSync(`${backupFile}.sha256`, 'utf8'), /^[a-f0-9]{64}  moving-20261001T010203Z\.dump/);
  const restoreResult = spawnSync('bash', [resolve(root, 'scripts/backend-restore.sh'), backupFile], { env, encoding: 'utf8' }); assert.equal(restoreResult.status, 0, restoreResult.stderr); assert.match(readFileSync(log, 'utf8'), /--clean/); assert.match(readFileSync(log, 'utf8'), /moving-20261001T010203Z\.dump/);
});
