import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { runMigrations } from "../src/migrate.mjs";

const runDatabaseIntegration = process.env.RUN_DB_INTEGRATION === "1";
const databaseUrl = readDatabaseUrl();

function readDatabaseUrl() {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  const testDirectory = dirname(fileURLToPath(import.meta.url));
  const envPath = resolve(testDirectory, "../../../..", ".env");
  const lines = existsSync(envPath) ? readFileSync(envPath, "utf8") : "".split(/\r?\n/);
  const line = lines.find((value) => value.startsWith("DATABASE_URL="));
  return line?.slice("DATABASE_URL=".length).replace(/^"|"$/g, "") ?? "";
}

const integration = runDatabaseIntegration ? test : test.skip;

integration("applies the foundation migration once inside an isolated schema", async (t) => {
  assert.ok(databaseUrl, "DATABASE_URL or TEST_DATABASE_URL is required");
  const schema = `backend_test_${randomUUID().replaceAll("-", "")}`;
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  await client.query(`CREATE SCHEMA "${schema}"`);
  await client.query(`SET search_path TO "${schema}"`);
  t.after(async () => {
    await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await client.end();
  });

  await runMigrations(client);
  await runMigrations(client);

  const { rows } = await client.query("SELECT to_regclass('staff_account') AS name");
  assert.equal(rows[0].name, "staff_account");
  const migrations = await client.query("SELECT filename FROM schema_migrations");
  assert.deepEqual(migrations.rows, [
    { filename: "001_backend_foundation.sql" },
    { filename: "002_demo_data_support.sql" },
    { filename: "003_public_intake_consent.sql" },
    { filename: "004_public_intake_move_details.sql" },
    { filename: "005_intake_workflow_metadata.sql" },
    { filename: "006_intake_workflow_version.sql" },
    { filename: "007_consultation_notes.sql" },
    { filename: "008_estimate_versions.sql" },
    { filename: "009_intake_attachments.sql" },
    { filename: "010_review_tokens.sql" },
    { filename: "011_review_token_attachments.sql" },
    { filename: "012_review_admin_replies.sql" },
    { filename: "013_featured_review_order.sql" },
    { filename: "014_resource_unavailability.sql" },
    { filename: "015_field_records.sql" },
    { filename: "016_completion_reports.sql" },
    { filename: "017_completion_report_attachments.sql" },
    { filename: "018_completion_report_revisions.sql" },
    { filename: "019_attachment_descriptions.sql" },
    { filename: "020_attachment_retry_idempotency.sql" },
    { filename: "021_completion_report_resolved_follow_up.sql" },
    { filename: "022_attachment_upload_completion.sql" },
    { filename: "023_attachment_processed_images.sql" },
    { filename: "024_estimate_access_tokens.sql" },
    { filename: "025_attachment_categories.sql" },
  ]);
});
