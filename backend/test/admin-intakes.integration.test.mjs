import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { listAdminIntakes } from "../src/admin-intakes.mjs";
import { runMigrations } from "../src/migrate.mjs";

const integration = process.env.RUN_DB_INTEGRATION === "1" ? test : test.skip;
const databaseUrl = readDatabaseUrl();

function readDatabaseUrl() {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  const envPath = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..", ".env");
  const line = readFileSync(envPath, "utf8").split(/\r?\n/)
    .find((value) => value.startsWith("DATABASE_URL="));
  return line?.slice("DATABASE_URL=".length).replace(/^"|"$/g, "") ?? "";
}

async function withDatabase(t) {
  assert.ok(databaseUrl, "DATABASE_URL or TEST_DATABASE_URL is required");
  const schema = `backend_test_${randomUUID().replaceAll("-", "")}`;
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  await client.query(`CREATE SCHEMA "${schema}"`);
  await client.query(`SET search_path TO "${schema}"`);
  await runMigrations(client);
  t.after(async () => {
    await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await client.end();
  });
  return client;
}

integration("lists non-demo intakes with matching search and workflow filters", async (t) => {
  const client = await withDatabase(t);
  const { rows: [assignee] } = await client.query(
    "INSERT INTO staff_account (email, password_hash, role) VALUES ($1, $2, 'operator') RETURNING id",
    ["assignee@example.test", "hash"],
  );
  const { rows: [customer] } = await client.query(
    "INSERT INTO customer (full_name, phone) VALUES ($1, $2) RETURNING id",
    ["홍길동", "01012345678"],
  );
  await client.query(
    `INSERT INTO intake (
      customer_id, status, origin_summary, destination_summary, requested_date, intake_number,
      assigned_staff_account_id, channel, registered_by_staff_account_id, consent_basis, is_demo
    ) VALUES ($1, 'consulting', '서울 강남구', '서울 마포구', '2026-10-01', 'INT-101', $2, 'phone', $2, 'recorded_call', false)`,
    [customer.id, assignee.id],
  );
  await client.query(
    `INSERT INTO customer (full_name, phone) VALUES ('데모 고객', '00000000000');
     INSERT INTO intake (customer_id, status, intake_number, is_demo)
       SELECT id, 'received', 'INT-DEMO', true FROM customer WHERE phone = '00000000000'`,
  );

  const result = await listAdminIntakes(client, {
    query: "01012345678",
    status: "consulting",
    assigneeId: assignee.id,
    from: "2026-10-01",
    to: "2026-10-01",
    page: 1,
    pageSize: 20,
  });

  assert.deepEqual(result, {
    page: 1,
    pageSize: 20,
    total: 1,
    items: [{
      id: "intake_1",
      intakeNumber: "INT-101",
      status: "consulting",
      customer: { name: "홍길동", phone: "01012345678" },
      moveType: null,
      originSummary: "서울 강남구",
      destinationSummary: "서울 마포구",
      requestedDate: "2026-10-01",
      assignee: { id: assignee.id, email: "assignee@example.test" },
      channel: "phone",
    }],
  });
});
