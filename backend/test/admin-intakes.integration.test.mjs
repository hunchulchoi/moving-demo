import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { addConsultationNote, assignIntake, createManualIntake, getAdminIntake, listAdminIntakes, transitionIntakeStatus } from "../src/admin-intakes.mjs";
import { runMigrations } from "../src/migrate.mjs";
import { createAttachment } from "../src/storage/attachments.mjs";

const integration = process.env.RUN_DB_INTEGRATION === "1" ? test : test.skip;
const databaseUrl = readDatabaseUrl();

function readDatabaseUrl() {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  const envPath = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..", ".env");
  const line = existsSync(envPath) ? readFileSync(envPath, "utf8") : "".split(/\r?\n/)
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

integration("records the channel, staff member, consent basis, and audit event for a manual intake", async (t) => {
  const client = await withDatabase(t);
  const { rows: [operator] } = await client.query(
    "INSERT INTO staff_account (email, password_hash, role) VALUES ($1, $2, 'operator') RETURNING id",
    ["manual-operator@example.test", "hash"],
  );

  const result = await createManualIntake(client, {
    name: "김고객",
    phone: "01087654321",
    originSummary: "서울 송파구",
    destinationSummary: "서울 성동구",
    moveType: "studio",
    moveSize: "s",
    requestedDate: null,
    channel: "phone",
    consentBasis: "2026-09-10 recorded call",
  }, { actorStaffAccountId: operator.id });
  const stored = await client.query(
    "SELECT intake_number, channel, registered_by_staff_account_id, consent_basis FROM intake",
  );
  const audit = await client.query("SELECT actor_staff_account_id, action, entity_type, entity_id FROM audit_event");

  assert.match(result.intakeNumber, /^INT-\d+$/);
  assert.deepEqual(stored.rows[0], {
    intake_number: result.intakeNumber,
    channel: "phone",
    registered_by_staff_account_id: operator.id,
    consent_basis: "2026-09-10 recorded call",
  });
  assert.deepEqual(audit.rows, [{
    actor_staff_account_id: operator.id,
    action: "intake.manually_created",
    entity_type: "intake",
    entity_id: result.intakeId.slice("intake_".length),
  }]);
});

integration("changes an intake status once with a reason and rejects a stale version", async (t) => {
  const client = await withDatabase(t);
  const { rows: [operator] } = await client.query(
    "INSERT INTO staff_account (email, password_hash, role) VALUES ($1, $2, 'operator') RETURNING id",
    ["transition-operator@example.test", "hash"],
  );
  const { rows: [customer] } = await client.query(
    "INSERT INTO customer (full_name, phone) VALUES ('상태 고객', '01022223333') RETURNING id",
  );
  const { rows: [intake] } = await client.query(
    "INSERT INTO intake (customer_id, status, intake_number, is_demo) VALUES ($1, 'new', 'INT-STATE-1', false) RETURNING id",
    [customer.id],
  );

  const changed = await transitionIntakeStatus(client, intake.id, {
    status: "on_hold", reason: "customer requested delay", version: 0,
  }, { actorStaffAccountId: operator.id });
  await assert.rejects(
    transitionIntakeStatus(client, intake.id, { status: "closed", reason: "duplicate", version: 0 }, { actorStaffAccountId: operator.id }),
    (error) => error.code === "version_conflict",
  );
  const audit = await client.query("SELECT action, reason, before_data, after_data FROM audit_event ORDER BY id");

  assert.deepEqual(changed, { id: `intake_${intake.id}`, status: "on_hold", version: 1 });
  assert.deepEqual(audit.rows, [{
    action: "intake.status_changed", reason: "customer requested delay",
    before_data: { status: "new", version: 0 }, after_data: { status: "on_hold", version: 1 },
  }]);
  await assert.rejects(
    transitionIntakeStatus(client, intake.id, { status: "booking_pending", version: 1 }, { actorStaffAccountId: operator.id }),
    (error) => error.code === "validation_error",
  );
});

integration("assigns staff and returns consultation notes with history", async (t) => {
  const client = await withDatabase(t);
  const { rows: staff } = await client.query(`INSERT INTO staff_account (email, password_hash, role) VALUES ('actor@example.test', 'hash', 'operator'), ('assignee@example.test', 'hash', 'operator') RETURNING id, email`);
  const { rows: [customer] } = await client.query("INSERT INTO customer (full_name, phone) VALUES ('상세 고객', '01044445555') RETURNING id");
  const { rows: [intake] } = await client.query("INSERT INTO intake (customer_id, status, intake_number, is_demo) VALUES ($1, 'consulting', 'INT-DETAIL-1', false) RETURNING id", [customer.id]);
  await assignIntake(client, intake.id, { assigneeId: Number(staff[1].id), nextContactAt: "2026-10-01T09:00:00+09:00", version: 0 }, { actorStaffAccountId: staff[0].id });
  await addConsultationNote(client, intake.id, { body: "오전 통화 후 견적 범위 안내" }, { actorStaffAccountId: staff[0].id });
  await createAttachment(client, { entityType: "intake", entityId: intake.id, purpose: "field_report", contentType: "image/jpeg", byteSize: 100, checksumSha256: "c".repeat(64) }, { bucket: "moving-private" });
  const { rows: [fieldRecord] } = await client.query("INSERT INTO field_record (intake_id,note,author_staff_account_id) VALUES ($1,'현장 메모',$2) RETURNING id,status,version,updated_at", [intake.id, staff[0].id]);
  const detail = await getAdminIntake(client, intake.id);
  assert.equal(detail.assignee.email, "assignee@example.test");
  assert.deepEqual(detail.notes, [{ body: "오전 통화 후 견적 범위 안내", author: { id: staff[0].id, email: "actor@example.test" } }]);
  assert.deepEqual(detail.history.map((event) => event.action), ["intake.assigned", "intake.note_added"]);
  assert.deepEqual(detail.history[0].actor, { id: staff[0].id, email: "actor@example.test" });
  assert.equal(typeof detail.history[0].createdAt, "string");
  assert.deepEqual(detail.attachments.map((attachment) => ({ purpose: attachment.purpose, contentType: attachment.contentType })), [{ purpose: "field_report", contentType: "image/jpeg" }]);
  assert.equal(JSON.stringify(detail.attachments).includes("object_key"), false);
  assert.deepEqual(detail.fieldRecords, [{ id: fieldRecord.id, status: "draft", version: 0, updatedAt: fieldRecord.updated_at.toISOString() }]);
});
