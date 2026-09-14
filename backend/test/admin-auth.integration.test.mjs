import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { hashPassword } from "../src/auth/passwords.mjs";
import { createSession, findActiveSession } from "../src/auth/sessions.mjs";
import { runMigrations } from "../src/migrate.mjs";
import { createServer } from "../src/server.mjs";
import { issueReviewToken, submitReview } from "../src/reviews.mjs";

const integration = process.env.RUN_DB_INTEGRATION === "1" ? test : test.skip;
const databaseUrl = readDatabaseUrl();

function readDatabaseUrl() {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  const envPath = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..", ".env");
  const line = existsSync(envPath) ? readFileSync(envPath, "utf8") : "".split(/\r?\n/)
    .find((value) => value.startsWith("DATABASE_URL="));
  return line?.slice("DATABASE_URL=".length).replace(/^"|"$/g, "") ?? "";
}

async function withServer(t, { verifyUpload = async () => ({ ContentLength: 10, ContentType: "image/jpeg" }), downloadObject = async () => Buffer.alloc(10), putObject = async () => {}, deleteObject = async () => {}, processImage = async () => ({ image: Buffer.alloc(10), thumbnail: Buffer.alloc(4) }) } = {}) {
  assert.ok(databaseUrl, "DATABASE_URL or TEST_DATABASE_URL is required");
  const schema = `backend_test_${randomUUID().replaceAll("-", "")}`;
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  await client.query(`CREATE SCHEMA "${schema}"`);
  await client.query(`SET search_path TO "${schema}"`);
  await runMigrations(client);
  const server = createServer({ client, attachmentStorage: { bucket: "moving-private", createUploadUrl: async () => "https://minio.test/upload", createDownloadUrl: async () => "https://minio.test/download", verifyUpload, downloadObject, putObject, deleteObject, processImage } });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    server.close();
    await once(server, "close");
    await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await client.end();
  });
  return { base, client };
}

integration("allows only administrators to read staff accounts and never returns password hashes", async (t) => {
  const { base, client } = await withServer(t);
  const { rows } = await client.query(
    `INSERT INTO staff_account (email, password_hash, role)
     VALUES ($1, $2, $3), ($4, $5, $6)
     RETURNING id, role`,
    ["admin@example.test", "admin-secret-hash", "admin", "operator@example.test", "operator-secret-hash", "operator"],
  );
  const admin = rows.find((staff) => staff.role === "admin");
  const operator = rows.find((staff) => staff.role === "operator");
  const adminToken = await createSession(client, admin.id);
  const operatorToken = await createSession(client, operator.id);

  const anonymous = await fetch(`${base}/api/v1/admin/staff`);
  const operatorResponse = await fetch(`${base}/api/v1/admin/staff`, {
    headers: { cookie: `session=${operatorToken}` },
  });
  const adminResponse = await fetch(`${base}/api/v1/admin/staff`, {
    headers: { cookie: `session=${adminToken}` },
  });
  const adminBody = await adminResponse.json();

  assert.equal(anonymous.status, 401);
  assert.equal(operatorResponse.status, 403);
  assert.equal(adminResponse.status, 200);
  assert.deepEqual(adminBody.staff.map(({ email, role }) => ({ email, role })), [
    { email: "admin@example.test", role: "admin" },
    { email: "operator@example.test", role: "operator" },
  ]);
  assert.equal(JSON.stringify(adminBody).includes("secret-hash"), false);
});

integration("lets an administrator register a team, vehicle, and scheduled team unavailability", async (t) => {
  const { base, client } = await withServer(t); const {rows:[admin]}=await client.query("INSERT INTO staff_account (email,password_hash,role) VALUES ('resource-admin@test','hash','admin') RETURNING id"); const cookie=`session=${await createSession(client,admin.id)}`;
  const teamResponse=await fetch(`${base}/api/v1/admin/teams`,{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({name:'강남 1팀'})}); const team=await teamResponse.json(); const vehicleResponse=await fetch(`${base}/api/v1/admin/vehicles`,{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({name:'1톤 탑차',plateNumber:'12가3456',teamId:team.id})}); const vehicle=await vehicleResponse.json(); const unavailableResponse=await fetch(`${base}/api/v1/admin/teams/${team.id}/unavailability`,{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({startsAt:'2026-10-01T00:00:00+09:00',endsAt:'2026-10-02T00:00:00+09:00',reason:'정기 휴무'})});
  assert.equal(teamResponse.status,201); assert.equal(vehicleResponse.status,201); assert.equal(unavailableResponse.status,201); assert.equal(vehicle.teamId,team.id);
});

integration("lets an administrator manage a team's active members", async (t) => {
  const { base, client } = await withServer(t); const {rows:[admin]}=await client.query("INSERT INTO staff_account (email,password_hash,role) VALUES ('team-members-admin@test','hash','admin') RETURNING id"); const {rows:[operator]}=await client.query("INSERT INTO staff_account (email,password_hash,role) VALUES ('team-member-operator@test','hash','operator') RETURNING id"); const {rows:[team]}=await client.query("INSERT INTO team (name) VALUES ('구성 팀') RETURNING id"); const cookie=`session=${await createSession(client,admin.id)}`;
  const added=await fetch(`${base}/api/v1/admin/teams/${team.id}/members`,{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({staffAccountId:operator.id})}); const detail=await fetch(`${base}/api/v1/admin/teams/${team.id}`,{headers:{cookie}}); const removed=await fetch(`${base}/api/v1/admin/teams/${team.id}/members/${operator.id}`,{method:'DELETE',headers:{cookie}}); const after=await fetch(`${base}/api/v1/admin/teams/${team.id}`,{headers:{cookie}});
  assert.equal(added.status,201); assert.equal((await detail.json()).members[0].id,operator.id); assert.equal(removed.status,204); assert.deepEqual((await after.json()).members,[]);
});

integration("reports affected bookings when an administrator deactivates a team", async (t) => {
  const { base, client } = await withServer(t); const {rows:[admin]}=await client.query("INSERT INTO staff_account (email,password_hash,role) VALUES ('resource-deactivate-admin@test','hash','admin') RETURNING id"); const {rows:[team]}=await client.query("INSERT INTO team (name) VALUES ('비활성 팀') RETURNING id"); const {rows:[customer]}=await client.query("INSERT INTO customer (full_name,phone) VALUES ('자원고객','01023231111') RETURNING id"); const {rows:[intake]}=await client.query("INSERT INTO intake (customer_id,status,intake_number,is_demo) VALUES ($1,'booking_pending','INT-RESOURCE',false) RETURNING id",[customer.id]); const {rows:[estimate]}=await client.query("INSERT INTO estimate (intake_id,status,amount_krw) VALUES ($1,'accepted',1) RETURNING id",[intake.id]); const {rows:[booking]}=await client.query("INSERT INTO booking (estimate_id,status) VALUES ($1,'assigned') RETURNING id",[estimate.id]); await client.query("INSERT INTO booking_assignment (booking_id,team_id) VALUES ($1,$2)",[booking.id,team.id]);
  const response=await fetch(`${base}/api/v1/admin/teams/${team.id}/availability`,{method:'PATCH',headers:{cookie:`session=${await createSession(client,admin.id)}`,'content-type':'application/json'},body:JSON.stringify({isActive:false,reason:'정비'})}); const body=await response.json(); const {rows:[stored]}=await client.query('SELECT is_active FROM team WHERE id=$1',[team.id]); assert.equal(response.status,200); assert.equal(body.affectedBookingCount,1); assert.equal(stored.is_active,false);
});

integration("records vehicle unavailability for scheduling conflict checks", async (t) => {
  const { base, client } = await withServer(t); const {rows:[admin]}=await client.query("INSERT INTO staff_account (email,password_hash,role) VALUES ('vehicle-downtime-admin@test','hash','admin') RETURNING id"); const {rows:[vehicle]}=await client.query("INSERT INTO vehicle (name,plate_number) VALUES ('휴무 차량','66가1234') RETURNING id");
  const response=await fetch(`${base}/api/v1/admin/vehicles/${vehicle.id}/unavailability`,{method:'POST',headers:{cookie:`session=${await createSession(client,admin.id)}`,'content-type':'application/json'},body:JSON.stringify({startsAt:'2026-10-01T00:00:00+09:00',endsAt:'2026-10-02T00:00:00+09:00',reason:'정비'})}); const body=await response.json();
  assert.equal(response.status,201); assert.equal(typeof body.id,'string');
});

integration("rejects a booking scheduled during vehicle unavailability", async (t) => {
  const { base, client } = await withServer(t); const {rows:[admin]}=await client.query("INSERT INTO staff_account (email,password_hash,role) VALUES ('vehicle-downtime-schedule-admin@test','hash','admin') RETURNING id"); const {rows:[operator]}=await client.query("INSERT INTO staff_account (email,password_hash,role) VALUES ('vehicle-downtime-schedule-operator@test','hash','operator') RETURNING id"); const {rows:[team]}=await client.query("INSERT INTO team (name) VALUES ('휴무 배정 팀') RETURNING id"); const {rows:[vehicle]}=await client.query("INSERT INTO vehicle (team_id,name,plate_number) VALUES ($1,'휴무 배정 차량','67가1234') RETURNING id",[team.id]); const {rows:[customer]}=await client.query("INSERT INTO customer (full_name,phone) VALUES ('휴무고객','01034342222') RETURNING id"); const {rows:[intake]}=await client.query("INSERT INTO intake (customer_id,status,intake_number,is_demo) VALUES ($1,'booking_pending','INT-DOWNTIME',false) RETURNING id",[customer.id]); const {rows:[estimate]}=await client.query("INSERT INTO estimate (intake_id,status,amount_krw) VALUES ($1,'accepted',1) RETURNING id",[intake.id]); const {rows:[booking]}=await client.query("INSERT INTO booking (estimate_id,status) VALUES ($1,'scheduled') RETURNING id",[estimate.id]);
  await fetch(`${base}/api/v1/admin/vehicles/${vehicle.id}/unavailability`,{method:'POST',headers:{cookie:`session=${await createSession(client,admin.id)}`,'content-type':'application/json'},body:JSON.stringify({startsAt:'2026-10-20T09:00:00+09:00',endsAt:'2026-10-20T12:00:00+09:00',reason:'정비'})}); const response=await fetch(`${base}/api/v1/admin/bookings/${booking.id}/schedule`,{method:'PUT',headers:{cookie:`session=${await createSession(client,operator.id)}`,'content-type':'application/json'},body:JSON.stringify({teamId:team.id,vehicleId:vehicle.id,startsAt:'2026-10-20T10:00:00+09:00',endsAt:'2026-10-20T11:00:00+09:00',reason:'배정'})});
  assert.equal(response.status,409); assert.equal((await response.json()).error.code,'schedule_conflict');
});

integration("reports affected bookings when an administrator deactivates a vehicle", async (t) => {
  const { base, client } = await withServer(t); const {rows:[admin]}=await client.query("INSERT INTO staff_account (email,password_hash,role) VALUES ('vehicle-deactivate-admin@test','hash','admin') RETURNING id"); const {rows:[team]}=await client.query("INSERT INTO team (name) VALUES ('차량 배정 팀') RETURNING id"); const {rows:[vehicle]}=await client.query("INSERT INTO vehicle (team_id,name,plate_number) VALUES ($1,'비활성 차량','65가1234') RETURNING id",[team.id]); const {rows:[customer]}=await client.query("INSERT INTO customer (full_name,phone) VALUES ('차량고객','01023232222') RETURNING id"); const {rows:[intake]}=await client.query("INSERT INTO intake (customer_id,status,intake_number,is_demo) VALUES ($1,'booking_pending','INT-VEHICLE',false) RETURNING id",[customer.id]); const {rows:[estimate]}=await client.query("INSERT INTO estimate (intake_id,status,amount_krw) VALUES ($1,'accepted',1) RETURNING id",[intake.id]); const {rows:[booking]}=await client.query("INSERT INTO booking (estimate_id,status) VALUES ($1,'assigned') RETURNING id",[estimate.id]); await client.query("INSERT INTO booking_assignment (booking_id,team_id,vehicle_id) VALUES ($1,$2,$3)",[booking.id,team.id,vehicle.id]);
  const response=await fetch(`${base}/api/v1/admin/vehicles/${vehicle.id}/availability`,{method:'PATCH',headers:{cookie:`session=${await createSession(client,admin.id)}`,'content-type':'application/json'},body:JSON.stringify({isActive:false,reason:'매각'})}); const body=await response.json(); const {rows:[stored]}=await client.query('SELECT is_active FROM vehicle WHERE id=$1',[vehicle.id]);
  assert.equal(response.status,200); assert.equal(body.affectedBookingCount,1); assert.equal(stored.is_active,false);
});

integration("assigns a scheduled booking and rejects an overlapping team or vehicle", async (t) => {
  const { base, client } = await withServer(t); const {rows:[operator]}=await client.query("INSERT INTO staff_account (email,password_hash,role) VALUES ('schedule-operator@test','hash','operator') RETURNING id"); const {rows:[team]}=await client.query("INSERT INTO team (name) VALUES ('일정 팀') RETURNING id"); const {rows:[vehicle]}=await client.query("INSERT INTO vehicle (team_id,name,plate_number) VALUES ($1,'1톤','77가1234') RETURNING id",[team.id]); const {rows:[customer]}=await client.query("INSERT INTO customer (full_name,phone) VALUES ('일정고객','01045451111') RETURNING id"); const {rows:[intake]}=await client.query("INSERT INTO intake (customer_id,status,intake_number,is_demo) VALUES ($1,'booking_pending','INT-SCHEDULE',false) RETURNING id",[customer.id]); const {rows:[estimate]}=await client.query("INSERT INTO estimate (intake_id,status,amount_krw) VALUES ($1,'accepted',1) RETURNING id",[intake.id]); const {rows:[booking]}=await client.query("INSERT INTO booking (estimate_id,status) VALUES ($1,'scheduled') RETURNING id",[estimate.id]); const cookie=`session=${await createSession(client,operator.id)}`;
  const first=await fetch(`${base}/api/v1/admin/bookings/${booking.id}/schedule`,{method:'PUT',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({teamId:team.id,vehicleId:vehicle.id,startsAt:'2026-10-10T09:00:00+09:00',endsAt:'2026-10-10T12:00:00+09:00',reason:'고객 확정'})}); const {rows:[estimate2]}=await client.query("INSERT INTO estimate (intake_id,version,status,amount_krw) VALUES ($1,2,'accepted',2) RETURNING id",[intake.id]); const {rows:[booking2]}=await client.query("INSERT INTO booking (estimate_id,status) VALUES ($1,'scheduled') RETURNING id",[estimate2.id]); const overlap=await fetch(`${base}/api/v1/admin/bookings/${booking2.id}/schedule`,{method:'PUT',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({teamId:team.id,vehicleId:vehicle.id,startsAt:'2026-10-10T10:00:00+09:00',endsAt:'2026-10-10T13:00:00+09:00',reason:'겹침 확인'})});
  assert.equal(first.status,200); assert.equal(overlap.status,409);
});

integration("records booking lifecycle transitions and releases resources on cancellation", async (t) => {
  const { base, client } = await withServer(t); const {rows:[operator]}=await client.query("INSERT INTO staff_account (email,password_hash,role) VALUES ('lifecycle-operator@test','hash','operator') RETURNING id"); const {rows:[team]}=await client.query("INSERT INTO team (name) VALUES ('전이 팀') RETURNING id"); const {rows:[vehicle]}=await client.query("INSERT INTO vehicle (team_id,name,plate_number) VALUES ($1,'2톤','88가1234') RETURNING id",[team.id]); const {rows:[customer]}=await client.query("INSERT INTO customer (full_name,phone) VALUES ('전이고객','01034341111') RETURNING id"); const {rows:[intake]}=await client.query("INSERT INTO intake (customer_id,status,intake_number,is_demo) VALUES ($1,'booking_pending','INT-LIFECYCLE',false) RETURNING id",[customer.id]); const {rows:[estimate]}=await client.query("INSERT INTO estimate (intake_id,status,amount_krw) VALUES ($1,'accepted',1) RETURNING id",[intake.id]); const {rows:[booking]}=await client.query("INSERT INTO booking (estimate_id,status,starts_at,ends_at) VALUES ($1,'assigned','2026-10-11T00:00:00Z','2026-10-11T03:00:00Z') RETURNING id",[estimate.id]); await client.query("INSERT INTO booking_assignment (booking_id,team_id,vehicle_id) VALUES ($1,$2,$3)",[booking.id,team.id,vehicle.id]); const cookie=`session=${await createSession(client,operator.id)}`;
  const started=await fetch(`${base}/api/v1/admin/bookings/${booking.id}/status`,{method:'PATCH',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({status:'in_progress',reason:'작업 시작'})}); const completed=await fetch(`${base}/api/v1/admin/bookings/${booking.id}/status`,{method:'PATCH',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({status:'completed',reason:'작업 완료'})}); const invalid=await fetch(`${base}/api/v1/admin/bookings/${booking.id}/status`,{method:'PATCH',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({status:'cancelled',reason:'잘못된 취소'})}); const {rows:[estimate2]}=await client.query("INSERT INTO estimate (intake_id,version,status,amount_krw) VALUES ($1,2,'accepted',2) RETURNING id",[intake.id]); const {rows:[cancelledBooking]}=await client.query("INSERT INTO booking (estimate_id,status,starts_at,ends_at) VALUES ($1,'assigned','2026-10-12T00:00:00Z','2026-10-12T03:00:00Z') RETURNING id",[estimate2.id]); await client.query("INSERT INTO booking_assignment (booking_id,team_id,vehicle_id) VALUES ($1,$2,$3)",[cancelledBooking.id,team.id,vehicle.id]); const cancelled=await fetch(`${base}/api/v1/admin/bookings/${cancelledBooking.id}/status`,{method:'PATCH',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({status:'cancelled',reason:'고객 취소'})}); const {rows:assignments}=await client.query('SELECT booking_id FROM booking_assignment WHERE booking_id=$1',[cancelledBooking.id]);
  assert.equal(started.status,200); assert.equal(completed.status,422); assert.equal(invalid.status,200); assert.equal(cancelled.status,200); assert.deepEqual(assignments,[]);
});

integration("lists Seoul-day consultation and move events separately from undated intakes", async (t) => {
  const { base, client } = await withServer(t); const {rows:[operator]}=await client.query("INSERT INTO staff_account (email,password_hash,role) VALUES ('calendar-operator@test','hash','operator') RETURNING id"); const {rows:[team]}=await client.query("INSERT INTO team (name) VALUES ('달력 팀') RETURNING id"); const {rows:[customer]}=await client.query("INSERT INTO customer (full_name,phone) VALUES ('달력고객','01045452222') RETURNING id"); const {rows:[intake]}=await client.query("INSERT INTO intake (customer_id,status,intake_number,is_demo,assigned_staff_account_id,next_contact_at) VALUES ($1,'consulting','INT-CALENDAR',false,$2,'2026-09-30T15:30:00Z') RETURNING id",[customer.id,operator.id]); const {rows:[estimate]}=await client.query("INSERT INTO estimate (intake_id,status,amount_krw) VALUES ($1,'accepted',1) RETURNING id",[intake.id]); const {rows:[booking]}=await client.query("INSERT INTO booking (estimate_id,status,starts_at,ends_at) VALUES ($1,'assigned','2026-09-30T15:30:00Z','2026-09-30T16:30:00Z') RETURNING id",[estimate.id]); await client.query('INSERT INTO booking_assignment (booking_id,team_id) VALUES ($1,$2)',[booking.id,team.id]); const {rows:[fieldRecord]}=await client.query('INSERT INTO field_record (booking_id,author_staff_account_id) VALUES ($1,$2) RETURNING id',[booking.id,operator.id]); const {rows:[unassignedEstimate]}=await client.query("INSERT INTO estimate (intake_id,version,status,amount_krw) VALUES ($1,2,'accepted',1) RETURNING id",[intake.id]); const {rows:[unassignedBooking]}=await client.query("INSERT INTO booking (estimate_id,status,starts_at,ends_at) VALUES ($1,'scheduled','2026-09-30T18:00:00Z','2026-09-30T19:00:00Z') RETURNING id",[unassignedEstimate.id]); const {rows:[undatedCustomer]}=await client.query("INSERT INTO customer (full_name,phone) VALUES ('미정고객','01045453333') RETURNING id"); const {rows:[undatedIntake]}=await client.query("INSERT INTO intake (customer_id,status,intake_number,is_demo,assigned_staff_account_id) VALUES ($1,'consulting','INT-UNDATED',false,$2) RETURNING id",[undatedCustomer.id,operator.id]);
  const response=await fetch(`${base}/api/v1/admin/schedule?from=2026-10-01&to=2026-10-01`,{headers:{cookie:`session=${await createSession(client,operator.id)}`}}); const body=await response.json();
  assert.equal(response.status,200); assert.deepEqual(body.events.map((event)=>event.type).sort(),['consultation','move']); assert.equal(body.events.find((event)=>event.type==='move').bookingId,String(booking.id)); assert.equal(body.events.find((event)=>event.type==='move').fieldRecord.id,String(fieldRecord.id)); assert.equal(body.events.find((event)=>event.type==='move').fieldRecord.status,'draft'); assert.deepEqual(body.unassignedBookings,[{bookingId:String(unassignedBooking.id),intakeId:String(intake.id),intakeNumber:'INT-CALENDAR',startsAt:'2026-09-30T18:00:00.000Z',endsAt:'2026-09-30T19:00:00.000Z'}]); assert.equal(body.undatedIntakes[0].intakeId,String(undatedIntake.id));
});

integration("saves a completion report draft and completes a booking only on report submission", async (t) => {
  const { base, client } = await withServer(t); const {rows:[operator]}=await client.query("INSERT INTO staff_account (email,password_hash,role) VALUES ('report-operator@test','hash','operator') RETURNING id"); const {rows:[customer]}=await client.query("INSERT INTO customer (full_name,phone) VALUES ('완료보고','01076761111') RETURNING id"); const {rows:[intake]}=await client.query("INSERT INTO intake (customer_id,status,intake_number,is_demo) VALUES ($1,'booking_pending','INT-REPORT',false) RETURNING id",[customer.id]); const {rows:[estimate]}=await client.query("INSERT INTO estimate (intake_id,status,amount_krw) VALUES ($1,'accepted',1) RETURNING id",[intake.id]); const {rows:[booking]}=await client.query("INSERT INTO booking (estimate_id,status) VALUES ($1,'in_progress') RETURNING id",[estimate.id]); const cookie=`session=${await createSession(client,operator.id)}`;
  const draft=await fetch(`${base}/api/v1/admin/bookings/${booking.id}/completion-report`,{method:'PUT',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({actualEndedAt:'2026-10-15T12:00:00+09:00',exceptionPresent:false,followUpRequired:false})}); const draftBody=await draft.json(); const attachmentResponse=await fetch(`${base}/api/v1/admin/bookings/${booking.id}/completion-report/attachments`,{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({contentType:'image/jpeg',byteSize:10,checksumSha256:'8'.repeat(64)})}); const attachment=await attachmentResponse.json(); const premature=await fetch(`${base}/api/v1/admin/bookings/${booking.id}/completion-report/submit`,{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({expectedVersion:draftBody.version})}); const confirmed=await fetch(`${base}/api/v1/admin/attachments/${attachment.attachment.id}/complete`,{method:'POST',headers:{cookie}}); const submitted=await fetch(`${base}/api/v1/admin/bookings/${booking.id}/completion-report/submit`,{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({expectedVersion:draftBody.version})}); const submittedBody=await submitted.json(); const {rows:[storedBooking]}=await client.query('SELECT status FROM booking WHERE id=$1',[booking.id]); const {rows:[storedAttachment]}=await client.query('SELECT uploaded_at,processed_at,thumbnail_object_key,byte_size FROM attachment WHERE id=$1',[attachment.attachment.id]); assert.equal(draft.status,201); assert.equal(attachmentResponse.status,201); assert.equal(attachment.uploadUrl,'https://minio.test/upload'); assert.equal(premature.status,422); assert.equal(confirmed.status,204); assert.ok(storedAttachment.uploaded_at); assert.ok(storedAttachment.processed_at); assert.equal(storedAttachment.thumbnail_object_key,`thumbnails/${attachment.attachment.id}`); assert.equal(Number(storedAttachment.byte_size),10); assert.equal(submitted.status,200); assert.equal(submittedBody.bookingStatus,'completed'); assert.equal(storedBooking.status,'completed');
});

integration("requires a no-photo reason and exposes a completion report with private attachments", async (t) => {
  const { base, client } = await withServer(t); const {rows:[operator]}=await client.query("INSERT INTO staff_account (email,password_hash,role) VALUES ('report-detail-operator@test','hash','operator') RETURNING id"); const {rows:[customer]}=await client.query("INSERT INTO customer (full_name,phone) VALUES ('보고서조회','01076762222') RETURNING id"); const {rows:[intake]}=await client.query("INSERT INTO intake (customer_id,status,intake_number,is_demo) VALUES ($1,'booking_pending','INT-REPORT-DETAIL',false) RETURNING id",[customer.id]); const {rows:[estimate]}=await client.query("INSERT INTO estimate (intake_id,status,amount_krw) VALUES ($1,'accepted',1) RETURNING id",[intake.id]); const {rows:[booking]}=await client.query("INSERT INTO booking (estimate_id,status) VALUES ($1,'in_progress') RETURNING id",[estimate.id]); const cookie=`session=${await createSession(client,operator.id)}`;
  const draft=await fetch(`${base}/api/v1/admin/bookings/${booking.id}/completion-report`,{method:'PUT',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({actualEndedAt:'2026-10-15T12:00:00+09:00',exceptionPresent:false,followUpRequired:false})}); const missingReason=await fetch(`${base}/api/v1/admin/bookings/${booking.id}/completion-report/submit`,{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({expectedVersion:(await draft.json()).version})}); const attachmentResponse=await fetch(`${base}/api/v1/admin/bookings/${booking.id}/completion-report/attachments`,{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({contentType:'image/png',byteSize:10,checksumSha256:'9'.repeat(64),description:'파손 부위',category:'damage'})}); const detail=await fetch(`${base}/api/v1/admin/bookings/${booking.id}/completion-report`,{headers:{cookie}}); const detailBody=await detail.json();
  assert.equal(missingReason.status,422); assert.equal(attachmentResponse.status,201); assert.equal(detail.status,200); assert.equal(detailBody.attachments.length,1); assert.equal(detailBody.attachments[0].description,'파손 부위'); assert.equal(detailBody.attachments[0].category,'damage'); assert.equal('objectKey' in detailBody.attachments[0],false);
});

integration("rejects completion photo confirmation when object metadata has a different MIME type", async (t) => {
  const { base, client } = await withServer(t, { verifyUpload: async () => ({ ContentLength: 10, ContentType: 'image/png' }) }); const {rows:[operator]}=await client.query("INSERT INTO staff_account (email,password_hash,role) VALUES ('report-mime-operator@test','hash','operator') RETURNING id"); const {rows:[customer]}=await client.query("INSERT INTO customer (full_name,phone) VALUES ('형식검증','01076762222') RETURNING id"); const {rows:[intake]}=await client.query("INSERT INTO intake (customer_id,status,intake_number,is_demo) VALUES ($1,'booking_pending','INT-REPORT-MIME',false) RETURNING id",[customer.id]); const {rows:[estimate]}=await client.query("INSERT INTO estimate (intake_id,status,amount_krw) VALUES ($1,'accepted',1) RETURNING id",[intake.id]); const {rows:[booking]}=await client.query("INSERT INTO booking (estimate_id,status) VALUES ($1,'in_progress') RETURNING id",[estimate.id]); const cookie=`session=${await createSession(client,operator.id)}`;
  await fetch(`${base}/api/v1/admin/bookings/${booking.id}/completion-report`,{method:'PUT',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({actualEndedAt:'2026-10-15T12:00:00+09:00',exceptionPresent:false,followUpRequired:false})}); const attachment=await fetch(`${base}/api/v1/admin/bookings/${booking.id}/completion-report/attachments`,{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({contentType:'image/jpeg',byteSize:10,checksumSha256:'7'.repeat(64)})}); const attachmentBody=await attachment.json(); const confirmed=await fetch(`${base}/api/v1/admin/attachments/${attachmentBody.attachment.id}/complete`,{method:'POST',headers:{cookie}});
  assert.equal(attachment.status,201); assert.equal(confirmed.status,422); assert.deepEqual(await confirmed.json(),{error:{code:'upload_incomplete'}});
});

integration("soft-deletes a draft completion photo and removes its private objects", async (t) => {
  const deletedKeys=[]; const { base, client } = await withServer(t, { deleteObject: async ({ objectKey }) => deletedKeys.push(objectKey) }); const {rows:[operator]}=await client.query("INSERT INTO staff_account (email,password_hash,role) VALUES ('report-delete-operator@test','hash','operator') RETURNING id"); const {rows:[customer]}=await client.query("INSERT INTO customer (full_name,phone) VALUES ('사진삭제','01076763333') RETURNING id"); const {rows:[intake]}=await client.query("INSERT INTO intake (customer_id,status,intake_number,is_demo) VALUES ($1,'booking_pending','INT-REPORT-DELETE',false) RETURNING id",[customer.id]); const {rows:[estimate]}=await client.query("INSERT INTO estimate (intake_id,status,amount_krw) VALUES ($1,'accepted',1) RETURNING id",[intake.id]); const {rows:[booking]}=await client.query("INSERT INTO booking (estimate_id,status) VALUES ($1,'in_progress') RETURNING id",[estimate.id]); const cookie=`session=${await createSession(client,operator.id)}`;
  const draft=await fetch(`${base}/api/v1/admin/bookings/${booking.id}/completion-report`,{method:'PUT',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({actualEndedAt:'2026-10-15T12:00:00+09:00',exceptionPresent:false,followUpRequired:false})}); const draftBody=await draft.json(); const uploaded=await fetch(`${base}/api/v1/admin/bookings/${booking.id}/completion-report/attachments`,{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({contentType:'image/jpeg',byteSize:10,checksumSha256:'6'.repeat(64)})}); const attachment=(await uploaded.json()).attachment; await fetch(`${base}/api/v1/admin/attachments/${attachment.id}/complete`,{method:'POST',headers:{cookie}}); const download=await fetch(`${base}/api/v1/admin/attachments/${attachment.id}/download`,{headers:{cookie}}); await client.query('UPDATE attachment SET thumbnail_object_key=$2 WHERE id=$1',[attachment.id,`thumbnails/${attachment.id}`]); const removed=await fetch(`${base}/api/v1/admin/attachments/${attachment.id}`,{method:'DELETE',headers:{cookie}}); const detail=await fetch(`${base}/api/v1/admin/bookings/${booking.id}/completion-report`,{headers:{cookie}}); const missingDownload=await fetch(`${base}/api/v1/admin/attachments/${attachment.id}/download`,{headers:{cookie}}); const submitted=await fetch(`${base}/api/v1/admin/bookings/${booking.id}/completion-report/submit`,{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({expectedVersion:draftBody.version})}); const {rows:[stored]}=await client.query('SELECT deleted_at,object_key FROM attachment WHERE id=$1',[attachment.id]);
  assert.equal(download.status,200); assert.deepEqual(await download.json(),{downloadUrl:'https://minio.test/download',contentType:'image/jpeg'}); assert.equal(removed.status,204); assert.equal((await detail.json()).attachments.length,0); assert.equal(missingDownload.status,404); assert.equal(submitted.status,422); assert.ok(stored.deleted_at); assert.deepEqual(deletedKeys.sort(),[stored.object_key,`thumbnails/${attachment.id}`].sort());
});

integration("updates a completion-report draft with a versioned revision history", async (t) => {
  const { base, client } = await withServer(t); const {rows:[operator]}=await client.query("INSERT INTO staff_account (email,password_hash,role) VALUES ('report-revision-operator@test','hash','operator') RETURNING id"); const {rows:[customer]}=await client.query("INSERT INTO customer (full_name,phone) VALUES ('보고서수정','01076763333') RETURNING id"); const {rows:[intake]}=await client.query("INSERT INTO intake (customer_id,status,intake_number,is_demo) VALUES ($1,'booking_pending','INT-REPORT-REVISION',false) RETURNING id",[customer.id]); const {rows:[estimate]}=await client.query("INSERT INTO estimate (intake_id,status,amount_krw) VALUES ($1,'accepted',1) RETURNING id",[intake.id]); const {rows:[booking]}=await client.query("INSERT INTO booking (estimate_id,status) VALUES ($1,'in_progress') RETURNING id",[estimate.id]); const cookie=`session=${await createSession(client,operator.id)}`;
  const created=await fetch(`${base}/api/v1/admin/bookings/${booking.id}/completion-report`,{method:'PUT',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({actualEndedAt:'2026-10-15T12:00:00+09:00',exceptionPresent:false,followUpRequired:false})}); const draft=await created.json(); const updated=await fetch(`${base}/api/v1/admin/bookings/${booking.id}/completion-report`,{method:'PATCH',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({expectedVersion:draft.version,actualEndedAt:'2026-10-15T13:00:00+09:00',exceptionPresent:true,exceptionCategory:'damage',exceptionNote:'가구 모서리 손상',followUpRequired:true,followUpNote:'보상 검토',noPhotoReason:'고객 요청'})}); const detail=await fetch(`${base}/api/v1/admin/bookings/${booking.id}/completion-report`,{headers:{cookie}}); const body=await detail.json();
  assert.equal(updated.status,200); assert.equal((await updated.json()).version,1); assert.equal(detail.status,200); assert.equal(body.exceptionCategory,'damage'); assert.equal(body.revisions.length,1); assert.equal(body.revisions[0].after.exceptionCategory,'damage');
});

integration("keeps completion-report follow-up resolution separate from booking completion", async (t) => {
  const { base, client } = await withServer(t); const {rows:staff}=await client.query("INSERT INTO staff_account (email,password_hash,role) VALUES ('followup-operator@test','hash','operator'),('followup-admin@test','hash','admin') RETURNING id,role"); const operator=staff.find((row)=>row.role==='operator'); const admin=staff.find((row)=>row.role==='admin'); const {rows:[customer]}=await client.query("INSERT INTO customer (full_name,phone) VALUES ('후속고객','01076764444') RETURNING id"); const {rows:[intake]}=await client.query("INSERT INTO intake (customer_id,status,intake_number,is_demo) VALUES ($1,'booking_pending','INT-FOLLOWUP',false) RETURNING id",[customer.id]); const {rows:[estimate]}=await client.query("INSERT INTO estimate (intake_id,status,amount_krw) VALUES ($1,'accepted',1) RETURNING id",[intake.id]); const {rows:[booking]}=await client.query("INSERT INTO booking (estimate_id,status) VALUES ($1,'in_progress') RETURNING id",[estimate.id]); const operatorCookie=`session=${await createSession(client,operator.id)}`;
  const draft=await fetch(`${base}/api/v1/admin/bookings/${booking.id}/completion-report`,{method:'PUT',headers:{cookie:operatorCookie,'content-type':'application/json'},body:JSON.stringify({actualEndedAt:'2026-10-15T12:00:00+09:00',exceptionPresent:false,followUpRequired:true,followUpNote:'보상 확인',noPhotoReason:'고객 요청'})}); const draftBody=await draft.json(); const submitted=await fetch(`${base}/api/v1/admin/bookings/${booking.id}/completion-report/submit`,{method:'POST',headers:{cookie:operatorCookie,'content-type':'application/json'},body:JSON.stringify({expectedVersion:draftBody.version})}); const submittedBody=await submitted.json(); const operatorResolve=await fetch(`${base}/api/v1/admin/bookings/${booking.id}/completion-report/follow-up`,{method:'PATCH',headers:{cookie:operatorCookie,'content-type':'application/json'},body:JSON.stringify({expectedVersion:submittedBody.version,status:'resolved'})}); const resolved=await fetch(`${base}/api/v1/admin/bookings/${booking.id}/completion-report/follow-up`,{method:'PATCH',headers:{cookie:`session=${await createSession(client,admin.id)}`,'content-type':'application/json'},body:JSON.stringify({expectedVersion:submittedBody.version,status:'resolved'})}); const detail=await fetch(`${base}/api/v1/admin/bookings/${booking.id}/completion-report`,{headers:{cookie:operatorCookie}});
  const resolvedBody=await resolved.json(); assert.equal(operatorResolve.status,403); assert.equal(resolved.status,200,JSON.stringify(resolvedBody)); assert.equal(resolvedBody.followUpStatus,'resolved'); assert.equal((await detail.json()).followUpStatus,'resolved');
});

integration("lets an authenticated operator filter the intake list", async (t) => {
  const { base, client } = await withServer(t);
  const { rows: [operator] } = await client.query(
    "INSERT INTO staff_account (email, password_hash, role) VALUES ($1, $2, 'operator') RETURNING id",
    ["intake-operator@example.test", "hash"],
  );
  const { rows: [customer] } = await client.query(
    "INSERT INTO customer (full_name, phone) VALUES ($1, $2) RETURNING id",
    ["홍길동", "01012345678"],
  );
  await client.query(
    `INSERT INTO intake (customer_id, status, intake_number, is_demo)
     VALUES ($1, 'consulting', 'INT-HTTP-1', false)`,
    [customer.id],
  );
  const token = await createSession(client, operator.id);

  const anonymous = await fetch(`${base}/api/v1/admin/intakes`);
  const response = await fetch(`${base}/api/v1/admin/intakes?status=consulting&page=1&pageSize=10`, {
    headers: { cookie: `session=${token}` },
  });
  const body = await response.json();

  assert.equal(anonymous.status, 401);
  assert.equal(response.status, 200);
  assert.equal(body.total, 1);
  assert.equal(body.items[0].intakeNumber, "INT-HTTP-1");
});

integration("returns non-demo intake and booking analytics for an authorized operator", async (t) => {
  const { base, client } = await withServer(t); const {rows:[operator]}=await client.query("INSERT INTO staff_account (email,password_hash,role) VALUES ('analytics-operator@test','hash','operator') RETURNING id"); const {rows:[customer]}=await client.query("INSERT INTO customer (full_name,phone) VALUES ('통계고객','01022334455') RETURNING id"); const {rows:[intake]}=await client.query("INSERT INTO intake (customer_id,status,intake_number,is_demo,move_type,origin_summary) VALUES ($1,'booking_pending','INT-ANALYTICS',false,'household','서울 중구') RETURNING id",[customer.id]); const {rows:[estimate]}=await client.query("INSERT INTO estimate (intake_id,status,amount_krw) VALUES ($1,'accepted',500000) RETURNING id",[intake.id]); await client.query("INSERT INTO booking (estimate_id,status,starts_at,ends_at) VALUES ($1,'completed','2026-10-01T00:00:00Z','2026-10-01T03:00:00Z')",[estimate.id]); const {rows:[estimate2]}=await client.query("INSERT INTO estimate (intake_id,version,status,amount_krw) VALUES ($1,2,'accepted',600000) RETURNING id",[intake.id]); await client.query("INSERT INTO booking (estimate_id,status,starts_at,ends_at) VALUES ($1,'cancelled','2026-10-02T00:00:00Z','2026-10-02T03:00:00Z')",[estimate2.id]);
  const cookie=`session=${await createSession(client,operator.id)}`; const response=await fetch(`${base}/api/v1/admin/analytics?from=2020-01-01&to=2030-12-31`,{headers:{cookie}}); const body=await response.json(); const csvResponse=await fetch(`${base}/api/v1/admin/analytics.csv?from=2020-01-01&to=2030-12-31`,{headers:{cookie}}); const csv=await csvResponse.text(); assert.equal(response.status,200); assert.equal(csvResponse.status,200); assert.match(csv,/접수,1/); assert.match(csv,/지역:서울 중구,1/); assert.equal(csv.includes('01022334455'),false); assert.equal(body.intakes,1); assert.equal(body.bookings,2); assert.equal(body.bookingConversionRate,1); assert.equal(body.completed,1); assert.equal(body.cancelled,1); assert.equal(body.confirmedEstimateAmountKrw,500000); assert.deepEqual(body.byMoveType,[{moveType:'household',intakes:1}]);
});

integration("provides dashboard counts with today's schedule and period analytics", async (t) => {
  const { base, client } = await withServer(t); const {rows:[operator]}=await client.query("INSERT INTO staff_account (email,password_hash,role) VALUES ('dashboard-operator@test','hash','operator') RETURNING id"); const {rows:[customer]}=await client.query("INSERT INTO customer (full_name,phone) VALUES ('대시고객','01012344321') RETURNING id"); const {rows:[intake]}=await client.query("INSERT INTO intake (customer_id,status,intake_number,is_demo,created_at) VALUES ($1,'consulting','INT-DASH',false,'2026-10-01T01:00:00Z') RETURNING id",[customer.id]); const {rows:[estimate]}=await client.query("INSERT INTO estimate (intake_id,status,amount_krw) VALUES ($1,'accepted',1) RETURNING id",[intake.id]); const {rows:[booking]}=await client.query("INSERT INTO booking (estimate_id,status,starts_at,ends_at) VALUES ($1,'scheduled','2026-10-01T01:00:00Z','2026-10-01T02:00:00Z') RETURNING id",[estimate.id]);
  const response=await fetch(`${base}/api/v1/admin/dashboard?date=2026-10-01&from=2026-10-01&to=2026-10-01`,{headers:{cookie:`session=${await createSession(client,operator.id)}`}}); const body=await response.json();
  assert.equal(response.status,200); assert.equal(body.pendingIntakes,1); assert.equal(body.analytics.intakes,1); assert.equal(body.today.unassignedBookings[0].bookingId,String(booking.id));
});

integration("aggregates analytics by Asia-Seoul calendar days", async (t) => {
  const { base, client } = await withServer(t); const {rows:[operator]}=await client.query("INSERT INTO staff_account (email,password_hash,role) VALUES ('analytics-seoul-operator@test','hash','operator') RETURNING id"); const {rows:[customer]}=await client.query("INSERT INTO customer (full_name,phone) VALUES ('자정통계','01022335555') RETURNING id"); const {rows:[includedIntake]}=await client.query("INSERT INTO intake (customer_id,status,intake_number,is_demo,created_at) VALUES ($1,'booking_pending','INT-ANALYTICS-KST-1',false,'2026-09-30T15:30:00Z') RETURNING id",[customer.id]); const {rows:[includedEstimate]}=await client.query("INSERT INTO estimate (intake_id,status,amount_krw) VALUES ($1,'accepted',100) RETURNING id",[includedIntake.id]); await client.query("INSERT INTO booking (estimate_id,status,starts_at,ends_at) VALUES ($1,'completed','2026-09-30T15:30:00Z','2026-09-30T16:30:00Z')",[includedEstimate.id]); const {rows:[excludedIntake]}=await client.query("INSERT INTO intake (customer_id,status,intake_number,is_demo,created_at) VALUES ($1,'booking_pending','INT-ANALYTICS-KST-2',false,'2026-10-01T15:00:00Z') RETURNING id",[customer.id]); const {rows:[excludedEstimate]}=await client.query("INSERT INTO estimate (intake_id,status,amount_krw) VALUES ($1,'accepted',200) RETURNING id",[excludedIntake.id]); await client.query("INSERT INTO booking (estimate_id,status,starts_at,ends_at) VALUES ($1,'completed','2026-10-01T15:00:00Z','2026-10-01T16:00:00Z')",[excludedEstimate.id]);
  const response=await fetch(`${base}/api/v1/admin/analytics?from=2026-10-01&to=2026-10-01`,{headers:{cookie:`session=${await createSession(client,operator.id)}`}}); const body=await response.json();
  assert.equal(response.status,200); assert.equal(body.intakes,1); assert.equal(body.bookings,1); assert.equal(body.confirmedEstimateAmountKrw,100);
});

integration("groups intake analytics by origin region and assignee", async (t) => {
  const { base, client } = await withServer(t); const {rows:staff}=await client.query("INSERT INTO staff_account (email,password_hash,role) VALUES ('analytics-group-operator@test','hash','operator'),('analytics-group-assignee@test','hash','operator') RETURNING id,email"); const operator=staff[0]; const assignee=staff[1]; const {rows:[customer]}=await client.query("INSERT INTO customer (full_name,phone) VALUES ('그룹통계','01022336666') RETURNING id"); await client.query("INSERT INTO intake (customer_id,status,intake_number,is_demo,origin_summary,assigned_staff_account_id,created_at) VALUES ($1,'consulting','INT-ANALYTICS-GROUP-1',false,'서울 강남구',$2,'2026-10-01T01:00:00Z'),($1,'consulting','INT-ANALYTICS-GROUP-2',false,'부산 해운대구',$2,'2026-10-01T02:00:00Z')",[customer.id,assignee.id]);
  const response=await fetch(`${base}/api/v1/admin/analytics?from=2026-10-01&to=2026-10-01`,{headers:{cookie:`session=${await createSession(client,operator.id)}`}}); const body=await response.json();
  assert.equal(response.status,200); assert.deepEqual([...body.byOriginRegion].sort((left,right)=>left.originRegion.localeCompare(right.originRegion)),[{originRegion:'부산 해운대구',intakes:1},{originRegion:'서울 강남구',intakes:1}]); assert.deepEqual(body.byAssignee,[{staffAccountId:String(assignee.id),email:assignee.email,intakes:2}]);
});

integration("lets an authenticated operator create an auditable manual intake", async (t) => {
  const { base, client } = await withServer(t);
  const { rows: [operator] } = await client.query(
    "INSERT INTO staff_account (email, password_hash, role) VALUES ($1, $2, 'operator') RETURNING id",
    ["manual-http-operator@example.test", "hash"],
  );
  const token = await createSession(client, operator.id);
  const response = await fetch(`${base}/api/v1/admin/intakes`, {
    method: "POST",
    headers: { cookie: `session=${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      name: "김고객", phone: "01087654321", originSummary: "서울 송파구", destinationSummary: "서울 성동구",
      moveType: "studio", moveSize: "s", requestedDate: null, channel: "phone", consentBasis: "recorded call",
    }),
  });
  const body = await response.json();
  const audit = await client.query("SELECT action, actor_staff_account_id FROM audit_event");

  assert.equal(response.status, 201);
  assert.match(body.intakeNumber, /^INT-\d+$/);
  assert.deepEqual(audit.rows, [{ action: "intake.manually_created", actor_staff_account_id: operator.id }]);
});

integration("creates a draft field record for a booking without completing that booking", async (t) => {
  const { base, client } = await withServer(t); const {rows:[operator]}=await client.query("INSERT INTO staff_account (email,password_hash,role) VALUES ('field-operator@test','hash','operator') RETURNING id"); const {rows:[customer]}=await client.query("INSERT INTO customer (full_name,phone) VALUES ('현장기록','01089881111') RETURNING id"); const {rows:[intake]}=await client.query("INSERT INTO intake (customer_id,status,intake_number,is_demo) VALUES ($1,'booking_pending','INT-FIELD',false) RETURNING id",[customer.id]); const {rows:[estimate]}=await client.query("INSERT INTO estimate (intake_id,status,amount_krw) VALUES ($1,'accepted',1) RETURNING id",[intake.id]); const {rows:[booking]}=await client.query("INSERT INTO booking (estimate_id,status) VALUES ($1,'assigned') RETURNING id",[estimate.id]);
  const cookie=`session=${await createSession(client,operator.id)}`; const response=await fetch(`${base}/api/v1/admin/field-records`,{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({bookingId:booking.id,note:'엘리베이터 확인'})}); const body=await response.json(); const measurementResponse=await fetch(`${base}/api/v1/admin/field-records/${body.id}/measurements`,{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({expectedVersion:0,category:'access',label:'현관문 폭',width:95.5,unit:'cm',note:'문틀 제외'})}); const measurement=await measurementResponse.json(); const updateResponse=await fetch(`${base}/api/v1/admin/field-records/${body.id}`,{method:'PATCH',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({expectedVersion:measurement.version,note:'현장 재확인'})}); const updated=await updateResponse.json(); const rejectedAttachment=await fetch(`${base}/api/v1/admin/field-records/${body.id}/attachments`,{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({contentType:'application/pdf',byteSize:10,checksumSha256:'a'.repeat(64)})}); const attachmentInput={contentType:'image/jpeg',byteSize:10,checksumSha256:'9'.repeat(64)}; const attachmentResponse=await fetch(`${base}/api/v1/admin/field-records/${body.id}/attachments`,{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify(attachmentInput)}); const attachment=await attachmentResponse.json(); const retriedAttachment=await fetch(`${base}/api/v1/admin/field-records/${body.id}/attachments`,{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify(attachmentInput)}); const retried=await retriedAttachment.json(); const detailResponse=await fetch(`${base}/api/v1/admin/field-records/${body.id}`,{headers:{cookie}}); const detail=await detailResponse.json(); const deletedMeasurement=await fetch(`${base}/api/v1/admin/field-records/${body.id}/measurements/${measurement.id}`,{method:'DELETE',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({expectedVersion:updated.version})}); const afterDelete=await fetch(`${base}/api/v1/admin/field-records/${body.id}`,{headers:{cookie}}); const {rows:[storedBooking]}=await client.query('SELECT status FROM booking WHERE id=$1',[booking.id]); assert.equal(response.status,201); assert.equal(measurementResponse.status,201); assert.equal(updateResponse.status,200); assert.equal(updated.version,2); assert.equal(rejectedAttachment.status,422); assert.equal(attachmentResponse.status,201); assert.equal(retriedAttachment.status,201); assert.equal(retried.attachment.id,attachment.attachment.id); assert.equal(detailResponse.status,200); assert.equal(detail.attachments.length,1); assert.equal(detail.note,'현장 재확인'); assert.equal(detail.measurements[0].label,'현관문 폭'); assert.equal(deletedMeasurement.status,200); assert.equal((await afterDelete.json()).measurements.length,0); assert.equal(detail.attachments[0].id,attachment.attachment.id); assert.equal(attachment.uploadUrl,'https://minio.test/upload'); assert.equal(attachment.attachment.purpose,'field_report'); assert.equal(measurement.version,1); assert.equal(body.status,'draft'); assert.equal(body.version,0); assert.equal(storedBooking.status,'assigned');
});

integration("returns the existing field-record draft when a mobile save is retried", async (t) => {
  const { base, client } = await withServer(t); const {rows:[operator]}=await client.query("INSERT INTO staff_account (email,password_hash,role) VALUES ('field-retry-operator@test','hash','operator') RETURNING id"); const {rows:[customer]}=await client.query("INSERT INTO customer (full_name,phone) VALUES ('현장재시도','01076765555') RETURNING id"); const {rows:[intake]}=await client.query("INSERT INTO intake (customer_id,status,intake_number,is_demo) VALUES ($1,'booking_pending','INT-FIELD-RETRY',false) RETURNING id",[customer.id]); const cookie=`session=${await createSession(client,operator.id)}`; const body=JSON.stringify({intakeId:intake.id,note:'입구 폭 확인'});
  const first=await fetch(`${base}/api/v1/admin/field-records`,{method:'POST',headers:{cookie,'content-type':'application/json'},body}); const retried=await fetch(`${base}/api/v1/admin/field-records`,{method:'POST',headers:{cookie,'content-type':'application/json'},body}); const {rows}=await client.query('SELECT id,note FROM field_record WHERE intake_id=$1',[intake.id]);
  assert.equal(first.status,201); assert.equal(retried.status,200); assert.equal((await retried.json()).id,(await first.clone().json()).id); assert.equal(rows.length,1); assert.equal(rows[0].note,'입구 폭 확인');
});

integration("updates a field measurement with a fresh record version", async (t) => {
  const { base, client }=await withServer(t); const {rows:[staff]}=await client.query("INSERT INTO staff_account (email,password_hash,role) VALUES ('measurement-update@test','hash','operator') RETURNING id"); const {rows:[customer]}=await client.query("INSERT INTO customer (full_name,phone) VALUES ('실측수정','01077778888') RETURNING id"); const {rows:[intake]}=await client.query("INSERT INTO intake (customer_id,status,intake_number,is_demo) VALUES ($1,'booking_pending','INT-MEASURE-UPDATE',false) RETURNING id",[customer.id]); const cookie=`session=${await createSession(client,staff.id)}`;
  const record=await (await fetch(`${base}/api/v1/admin/field-records`,{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({intakeId:intake.id})})).json(); const measurement=await (await fetch(`${base}/api/v1/admin/field-records/${record.id}/measurements`,{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({expectedVersion:record.version,category:'access',label:'현관 폭',width:900,unit:'mm'})})).json(); const response=await fetch(`${base}/api/v1/admin/field-records/${record.id}/measurements/${measurement.id}`,{method:'PATCH',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({expectedVersion:measurement.version,category:'access',label:'현관 폭 재측정',width:95.5,unit:'cm',note:'문틀 제외'})}); const detail=await fetch(`${base}/api/v1/admin/field-records/${record.id}`,{headers:{cookie}});
  assert.equal(response.status,200); assert.equal((await response.json()).version,2); const saved=(await detail.json()).measurements[0]; assert.equal(saved.label,'현관 폭 재측정'); assert.equal(Number(saved.widthMm),955); assert.equal(saved.measuredByStaffAccountId,String(staff.id));
});

integration("submits a field record without changing the booking status", async (t) => {
  const { base, client } = await withServer(t); const {rows:[operator]}=await client.query("INSERT INTO staff_account (email,password_hash,role) VALUES ('field-submit-operator@test','hash','operator') RETURNING id"); const {rows:[customer]}=await client.query("INSERT INTO customer (full_name,phone) VALUES ('현장제출','01089882222') RETURNING id"); const {rows:[intake]}=await client.query("INSERT INTO intake (customer_id,status,intake_number,is_demo) VALUES ($1,'booking_pending','INT-FIELD-SUBMIT',false) RETURNING id",[customer.id]); const {rows:[estimate]}=await client.query("INSERT INTO estimate (intake_id,status,amount_krw) VALUES ($1,'accepted',1) RETURNING id",[intake.id]); const {rows:[booking]}=await client.query("INSERT INTO booking (estimate_id,status) VALUES ($1,'assigned') RETURNING id",[estimate.id]); const cookie=`session=${await createSession(client,operator.id)}`;
  const draft=await fetch(`${base}/api/v1/admin/field-records`,{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({bookingId:booking.id,note:'확정 전'})}); const record=await draft.json(); const submitted=await fetch(`${base}/api/v1/admin/field-records/${record.id}/submit`,{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({expectedVersion:record.version})}); const edit=await fetch(`${base}/api/v1/admin/field-records/${record.id}`,{method:'PATCH',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({expectedVersion:record.version+1,note:'수정'})}); const {rows:[storedBooking]}=await client.query('SELECT status FROM booking WHERE id=$1',[booking.id]);
  assert.equal(submitted.status,200); assert.equal((await submitted.json()).status,'submitted'); assert.equal(edit.status,422); assert.equal(storedBooking.status,'assigned');
});

integration("lists scheduled field work with team and field-record status", async (t) => {
  const { base, client } = await withServer(t); const {rows:[operator]}=await client.query("INSERT INTO staff_account (email,password_hash,role) VALUES ('field-list-operator@test','hash','operator') RETURNING id"); const {rows:[team]}=await client.query("INSERT INTO team (name) VALUES ('현장 목록 팀') RETURNING id"); const {rows:[vehicle]}=await client.query("INSERT INTO vehicle (team_id,name,plate_number) VALUES ($1,'3톤','99가1234') RETURNING id",[team.id]); const {rows:[customer]}=await client.query("INSERT INTO customer (full_name,phone) VALUES ('현장목록','01092921111') RETURNING id"); const {rows:[intake]}=await client.query("INSERT INTO intake (customer_id,status,intake_number,is_demo,origin_summary) VALUES ($1,'booking_pending','INT-FIELD-LIST',false,'서울 성동구') RETURNING id",[customer.id]); const {rows:[estimate]}=await client.query("INSERT INTO estimate (intake_id,status,amount_krw) VALUES ($1,'accepted',1) RETURNING id",[intake.id]); const {rows:[booking]}=await client.query("INSERT INTO booking (estimate_id,status,starts_at,ends_at) VALUES ($1,'assigned','2026-10-20T00:00:00Z','2026-10-20T03:00:00Z') RETURNING id",[estimate.id]); await client.query("INSERT INTO booking_assignment (booking_id,team_id,vehicle_id) VALUES ($1,$2,$3)",[booking.id,team.id,vehicle.id]); await client.query("INSERT INTO field_record (booking_id,status,author_staff_account_id) VALUES ($1,'draft',$2)",[booking.id,operator.id]);
  const response=await fetch(`${base}/api/v1/admin/field-work?date=2026-10-20&teamId=${team.id}`,{headers:{cookie:`session=${await createSession(client,operator.id)}`}}); const body=await response.json(); assert.equal(response.status,200); assert.deepEqual(body,[{bookingId:booking.id,intakeNumber:'INT-FIELD-LIST',originSummary:'서울 성동구',teamName:'현장 목록 팀',status:'assigned',fieldRecordStatus:'draft'}]);
});

integration("lists assigned visit-estimate intakes as field work without a booking", async (t) => {
  const { base, client } = await withServer(t); const {rows:[operator]}=await client.query("INSERT INTO staff_account (email,password_hash,role) VALUES ('field-visit-operator@test','hash','operator') RETURNING id"); const {rows:[customer]}=await client.query("INSERT INTO customer (full_name,phone) VALUES ('방문견적','01092922222') RETURNING id"); const {rows:[intake]}=await client.query("INSERT INTO intake (customer_id,status,intake_number,is_demo,origin_summary,requested_date,assigned_staff_account_id) VALUES ($1,'consulting','INT-FIELD-VISIT',false,'서울 용산구','2026-10-21',$2) RETURNING id",[customer.id,operator.id]);
  const response=await fetch(`${base}/api/v1/admin/field-work?date=2026-10-21&assigneeId=${operator.id}`,{headers:{cookie:`session=${await createSession(client,operator.id)}`}}); const body=await response.json();
  assert.equal(response.status,200); assert.deepEqual(body,[{bookingId:null,intakeId:intake.id,intakeNumber:'INT-FIELD-VISIT',originSummary:'서울 용산구',teamName:null,status:'consulting',fieldRecordStatus:null,visitDate:'2026-10-21',assigneeId:operator.id}]);
});

integration("returns 409 for a stale intake status update", async (t) => {
  const { base, client } = await withServer(t);
  const { rows: [operator] } = await client.query(
    "INSERT INTO staff_account (email, password_hash, role) VALUES ($1, $2, 'operator') RETURNING id",
    ["status-http-operator@example.test", "hash"],
  );
  const { rows: [customer] } = await client.query(
    "INSERT INTO customer (full_name, phone) VALUES ('전이 고객', '01033334444') RETURNING id",
  );
  const { rows: [intake] } = await client.query(
    "INSERT INTO intake (customer_id, status, intake_number, is_demo) VALUES ($1, 'new', 'INT-HTTP-STATE', false) RETURNING id",
    [customer.id],
  );
  const token = await createSession(client, operator.id);
  const headers = { cookie: `session=${token}`, "content-type": "application/json" };
  const first = await fetch(`${base}/api/v1/admin/intakes/${intake.id}/status`, {
    method: "PATCH", headers, body: JSON.stringify({ status: "on_hold", reason: "customer asked", version: 0 }),
  });
  const stale = await fetch(`${base}/api/v1/admin/intakes/${intake.id}/status`, {
    method: "PATCH", headers, body: JSON.stringify({ status: "closed", reason: "duplicate", version: 0 }),
  });
  const staleBody = await stale.json();

  assert.equal(first.status, 200);
  assert.equal(stale.status, 409);
  assert.equal(staleBody.error.code, "version_conflict");
});

integration("lets an operator manage intake consultation details", async (t) => {
  const { base, client } = await withServer(t);
  const { rows: staff } = await client.query(`INSERT INTO staff_account (email, password_hash, role) VALUES ('detail-actor@example.test', 'hash', 'operator'), ('detail-assignee@example.test', 'hash', 'operator') RETURNING id`);
  const { rows: [customer] } = await client.query("INSERT INTO customer (full_name, phone) VALUES ('HTTP 상세', '01055556666') RETURNING id");
  const { rows: [intake] } = await client.query("INSERT INTO intake (customer_id, status, intake_number, is_demo) VALUES ($1, 'consulting', 'INT-DETAIL-HTTP', false) RETURNING id", [customer.id]);
  const headers = { cookie: `session=${await createSession(client, staff[0].id)}`, "content-type": "application/json" };
  const assign = await fetch(`${base}/api/v1/admin/intakes/${intake.id}/assignment`, { method: "PATCH", headers, body: JSON.stringify({ assigneeId: Number(staff[1].id), nextContactAt: "2026-10-01T09:00:00+09:00", version: 0 }) });
  const note = await fetch(`${base}/api/v1/admin/intakes/${intake.id}/notes`, { method: "POST", headers, body: JSON.stringify({ body: "상담 메모" }) });
  const detail = await fetch(`${base}/api/v1/admin/intakes/${intake.id}`, { headers });
  const body = await detail.json();
  assert.equal(assign.status, 204);
  assert.equal(note.status, 201);
  assert.equal(detail.status, 200);
  assert.equal(body.notes[0].body, "상담 메모");
});

integration("masks intake contact data for operators and reveals it only to administrators", async (t) => {
  const { base, client } = await withServer(t); const {rows:staff}=await client.query("INSERT INTO staff_account (email,password_hash,role) VALUES ('privacy-operator@test','hash','operator'),('privacy-admin@test','hash','admin') RETURNING id,role"); const operator=staff.find((row)=>row.role==='operator'); const admin=staff.find((row)=>row.role==='admin'); const {rows:[customer]}=await client.query("INSERT INTO customer (full_name,phone) VALUES ('개인정보 고객','01055556666') RETURNING id"); const {rows:[intake]}=await client.query("INSERT INTO intake (customer_id,status,intake_number,is_demo) VALUES ($1,'consulting','INT-PRIVACY',false) RETURNING id",[customer.id]);
  const operatorCookie=`session=${await createSession(client,operator.id)}`; const list=await fetch(`${base}/api/v1/admin/intakes`,{headers:{cookie:operatorCookie}}); const operatorDetail=await fetch(`${base}/api/v1/admin/intakes/${intake.id}`,{headers:{cookie:operatorCookie}}); const adminDetail=await fetch(`${base}/api/v1/admin/intakes/${intake.id}`,{headers:{cookie:`session=${await createSession(client,admin.id)}`}});
  assert.equal((await list.json()).items[0].customer.phone,'010****6666'); assert.equal((await operatorDetail.json()).customer.phone,'010****6666'); assert.equal((await adminDetail.json()).customer.phone,'01055556666');
});

integration("lets an operator create an accepted estimate and its booking", async (t) => {
  const { base, client } = await withServer(t);
  const { rows: [operator] } = await client.query("INSERT INTO staff_account (email, password_hash, role) VALUES ('estimate-http@example.test', 'hash', 'operator') RETURNING id");
  const { rows: [customer] } = await client.query("INSERT INTO customer (full_name, phone) VALUES ('HTTP 견적', '01099990000') RETURNING id");
  const { rows: [intake] } = await client.query("INSERT INTO intake (customer_id, status, intake_number, is_demo) VALUES ($1, 'estimate_proposed', 'INT-EST-HTTP', false) RETURNING id", [customer.id]);
  const headers = { cookie: `session=${await createSession(client, operator.id)}`, "content-type": "application/json" };
  const estimate = await fetch(`${base}/api/v1/admin/intakes/${intake.id}/estimates`, { method: "POST", headers, body: JSON.stringify({ amountKrw: 120000, workConditions: { boxes: 12 }, isMock: false, status: "accepted" }) });
  const estimateBody = await estimate.json();
  const booking = await fetch(`${base}/api/v1/admin/estimates/${estimateBody.id}/booking`, { method: "POST", headers, body: JSON.stringify({ startsAt: "2026-10-01T09:00:00+09:00", endsAt: "2026-10-01T12:00:00+09:00" }) });
  const bookingBody = await booking.json();
  assert.equal(estimate.status, 201);
  assert.equal(estimateBody.version, 1);
  assert.equal(booking.status, 201);
  assert.equal(bookingBody.status, "scheduled");
});

integration("lets an operator read estimate version history", async (t) => {
  const { base, client } = await withServer(t);
  const { rows: [operator] } = await client.query("INSERT INTO staff_account (email, password_hash, role) VALUES ('estimate-history@example.test', 'hash', 'operator') RETURNING id");
  const { rows: [customer] } = await client.query("INSERT INTO customer (full_name, phone) VALUES ('이력 고객', '01011112222') RETURNING id");
  const { rows: [intake] } = await client.query("INSERT INTO intake (customer_id, status, intake_number, is_demo) VALUES ($1, 'estimate_proposed', 'INT-EST-HISTORY', false) RETURNING id", [customer.id]);
  const headers = { cookie: `session=${await createSession(client, operator.id)}`, "content-type": "application/json" };
  await fetch(`${base}/api/v1/admin/intakes/${intake.id}/estimates`, { method: "POST", headers, body: JSON.stringify({ amountKrw: 100000, workConditions: {}, isMock: false, status: "draft" }) });
  const response = await fetch(`${base}/api/v1/admin/intakes/${intake.id}/estimates`, { headers });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(body.map((estimate) => estimate.version), [1]);
});

integration("issues a private upload URL for an intake field attachment", async (t) => {
  const { base, client } = await withServer(t);
  const { rows: [operator] } = await client.query("INSERT INTO staff_account (email, password_hash, role) VALUES ('field-upload@example.test', 'hash', 'operator') RETURNING id");
  const { rows: [customer] } = await client.query("INSERT INTO customer (full_name, phone) VALUES ('현장 업로드', '01034343434') RETURNING id");
  const { rows: [intake] } = await client.query("INSERT INTO intake (customer_id, status, intake_number, is_demo) VALUES ($1, 'consulting', 'INT-UPLOAD-1', false) RETURNING id", [customer.id]);
  const response = await fetch(`${base}/api/v1/admin/intakes/${intake.id}/attachments`, { method: "POST", headers: { cookie: `session=${await createSession(client, operator.id)}`, "content-type": "application/json" }, body: JSON.stringify({ purpose: "field_report", contentType: "image/jpeg", byteSize: 100, checksumSha256: "d".repeat(64) }) });
  const body = await response.json();
  assert.equal(response.status, 201);
  assert.equal(body.uploadUrl, "https://minio.test/upload");
  assert.equal(JSON.stringify(body).includes("objectKey"), false);
});

integration("rejects malformed intake attachment metadata with 422", async (t) => {
  const { base, client } = await withServer(t);
  const { rows: [operator] } = await client.query("INSERT INTO staff_account (email, password_hash, role) VALUES ('field-invalid@example.test', 'hash', 'operator') RETURNING id");
  const { rows: [customer] } = await client.query("INSERT INTO customer (full_name, phone) VALUES ('현장 오류', '01056565656') RETURNING id");
  const { rows: [intake] } = await client.query("INSERT INTO intake (customer_id, status, intake_number, is_demo) VALUES ($1, 'consulting', 'INT-UPLOAD-INVALID', false) RETURNING id", [customer.id]);
  const response = await fetch(`${base}/api/v1/admin/intakes/${intake.id}/attachments`, { method: "POST", headers: { cookie: `session=${await createSession(client, operator.id)}`, "content-type": "application/json" }, body: JSON.stringify({ purpose: "unknown", contentType: "", byteSize: 0, checksumSha256: "bad" }) });
  assert.equal(response.status, 422);
});

integration("submits a public review through an opaque token without exposing booking data", async (t) => {
  const { base, client } = await withServer(t);
  const { rows: [customer] } = await client.query("INSERT INTO customer (full_name, phone) VALUES ('후기 HTTP', '01078787878') RETURNING id"); const { rows: [intake] } = await client.query("INSERT INTO intake (customer_id,status,intake_number,is_demo) VALUES ($1,'completed','INT-REV-HTTP',false) RETURNING id",[customer.id]); const { rows: [estimate] } = await client.query("INSERT INTO estimate (intake_id,status,amount_krw) VALUES ($1,'accepted',1000) RETURNING id",[intake.id]); const { rows: [booking] } = await client.query("INSERT INTO booking (estimate_id,status) VALUES ($1,'completed') RETURNING id",[estimate.id]);
  const token = await issueReviewToken(client, booking.id, { actorStaffAccountId: null });
  const response = await fetch(`${base}/api/v1/public/review-tokens/${token}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ rating: 5, body: "좋았습니다", consentedForPublication: true }) });
  const body = await response.json();
  assert.equal(response.status, 201); assert.equal(body.status, "pending"); assert.equal(JSON.stringify(body).includes("01078787878"), false);
});

integration("lets a token holder withdraw public review consent", async (t) => {
  const { base, client } = await withServer(t); const {rows:[admin]}=await client.query("INSERT INTO staff_account (email,password_hash,role) VALUES ('withdraw-http-admin@test','hash','admin') RETURNING id"); const {rows:[customer]}=await client.query("INSERT INTO customer (full_name,phone) VALUES ('동의철회','01055554444') RETURNING id"); const {rows:[intake]}=await client.query("INSERT INTO intake (customer_id,status,intake_number,is_demo) VALUES ($1,'completed','INT-WITHDRAW-HTTP',false) RETURNING id",[customer.id]); const {rows:[estimate]}=await client.query("INSERT INTO estimate (intake_id,status,amount_krw) VALUES ($1,'accepted',1) RETURNING id",[intake.id]); const {rows:[booking]}=await client.query("INSERT INTO booking (estimate_id,status) VALUES ($1,'completed') RETURNING id",[estimate.id]); const token=await issueReviewToken(client,booking.id,{actorStaffAccountId:admin.id}); await submitReview(client,token,{rating:5,body:'동의 철회',consentedForPublication:true}); const {rows:[review]}=await client.query('SELECT id FROM review'); await client.query("UPDATE review SET status='published' WHERE id=$1",[review.id]);
  const response=await fetch(`${base}/api/v1/public/review-tokens/${token}/publication-consent`,{method:'DELETE'}); const {rows:[stored]}=await client.query('SELECT status,consented_for_publication FROM review WHERE id=$1',[review.id]); assert.equal(response.status,204); assert.deepEqual(stored,{status:'blinded',consented_for_publication:false});
});

integration("creates a private photo upload URL from a valid public review token", async (t) => {
  const { base, client } = await withServer(t); const { rows: [customer] } = await client.query("INSERT INTO customer (full_name, phone) VALUES ('사진후기','01067676666') RETURNING id"); const { rows: [intake] } = await client.query("INSERT INTO intake (customer_id,status,intake_number,is_demo) VALUES ($1,'completed','INT-PHOTO-HTTP',false) RETURNING id", [customer.id]); const { rows: [estimate] } = await client.query("INSERT INTO estimate (intake_id,status,amount_krw) VALUES ($1,'accepted',1) RETURNING id", [intake.id]); const { rows: [booking] } = await client.query("INSERT INTO booking (estimate_id,status) VALUES ($1,'completed') RETURNING id", [estimate.id]); const token = await issueReviewToken(client, booking.id, { actorStaffAccountId: null });
  const response = await fetch(`${base}/api/v1/public/review-tokens/${token}/attachments`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ contentType: 'image/jpeg', byteSize: 10, checksumSha256: 'e'.repeat(64) }) }); const body = await response.json(); const completed = await fetch(`${base}/api/v1/public/review-tokens/${token}/attachments/${body.attachment.id}/complete`, { method: 'POST' }); const { rows: [stored] } = await client.query('SELECT uploaded_at FROM attachment WHERE id=$1', [body.attachment.id]); assert.equal(response.status, 201); assert.equal(completed.status, 204); assert.ok(stored.uploaded_at); assert.equal(body.attachment.purpose, 'customer_review'); assert.equal(body.uploadUrl, 'https://minio.test/upload'); assert.equal(JSON.stringify(body).includes('objectKey'), false);
});

integration("returns only published consented reviews from the public API", async (t) => {
  const { base, client } = await withServer(t);
  const { rows: [customer] } = await client.query("INSERT INTO customer (full_name, phone) VALUES ('김후기','01066667777') RETURNING id"); const { rows: [intake] } = await client.query("INSERT INTO intake (customer_id,status,intake_number,is_demo,move_type,origin_summary) VALUES ($1,'completed','INT-PUB-HTTP',false,'studio','서울 마포구') RETURNING id",[customer.id]); const { rows: [estimate] } = await client.query("INSERT INTO estimate (intake_id,status,amount_krw) VALUES ($1,'accepted',1000) RETURNING id",[intake.id]); const { rows: [booking] } = await client.query("INSERT INTO booking (estimate_id,status) VALUES ($1,'completed') RETURNING id",[estimate.id]); const {rows:[review]}=await client.query("INSERT INTO review (booking_id,rating,body,consented_for_publication,status) VALUES ($1,4,'공개 API 후기',true,'published') RETURNING id",[booking.id]);
  const response=await fetch(`${base}/api/v1/public/reviews?moveType=studio&hasPhoto=false`); const body=await response.json(); const detailResponse=await fetch(`${base}/api/v1/public/reviews/${review.id}`); const detail=await detailResponse.json(); const invalidResponse=await fetch(`${base}/api/v1/public/reviews?moveType=invalid`);
  assert.equal(response.status,200); assert.equal(response.headers.get('cache-control'),'no-store'); assert.equal(body[0].customerName,'김*기'); assert.equal(detailResponse.status,200); assert.equal(detailResponse.headers.get('cache-control'),'no-store'); assert.equal(detail.body,'공개 API 후기'); assert.equal(invalidResponse.status,422); assert.equal(JSON.stringify(body).includes('01066667777'),false);
});

integration("returns a short-lived photo URL only for a published consented review", async (t) => {
  const { base, client } = await withServer(t); const { rows: [customer] } = await client.query("INSERT INTO customer (full_name,phone) VALUES ('공개사진','01068686868') RETURNING id"); const { rows: [intake] } = await client.query("INSERT INTO intake (customer_id,status,intake_number,is_demo) VALUES ($1,'completed','INT-PHOTO-DOWNLOAD',false) RETURNING id",[customer.id]); const { rows: [estimate] } = await client.query("INSERT INTO estimate (intake_id,status,amount_krw) VALUES ($1,'accepted',1) RETURNING id",[intake.id]); const { rows: [booking] } = await client.query("INSERT INTO booking (estimate_id,status) VALUES ($1,'completed') RETURNING id",[estimate.id]); const { rows: [review] } = await client.query("INSERT INTO review (booking_id,rating,body,consented_for_publication,status) VALUES ($1,5,'공개 사진',true,'published') RETURNING id",[booking.id]); const { rows: [attachment] } = await client.query("INSERT INTO attachment (entity_type,entity_id,purpose,bucket,object_key,content_type,byte_size,checksum_sha256) VALUES ('review',$1,'customer_review','moving-private','attachments/public-photo','image/jpeg',1,$2) RETURNING id",[review.id,'f'.repeat(64)]); await client.query("INSERT INTO review_attachment (review_id,attachment_id) VALUES ($1,$2)",[review.id,attachment.id]);
  const response=await fetch(`${base}/api/v1/public/reviews/${review.id}/attachments/${attachment.id}`); const body=await response.json(); const photo=await fetch(`${base}${body.downloadUrl}`); await client.query("UPDATE review SET status='blinded' WHERE id=$1",[review.id]); const blocked=await fetch(`${base}${body.downloadUrl}`); assert.equal(response.status,200); assert.equal(response.headers.get('cache-control'),'no-store'); assert.deepEqual(body,{downloadUrl:`/api/v1/public/reviews/${review.id}/attachments/${attachment.id}/content`,contentType:'image/jpeg'}); assert.equal(photo.status,200); assert.equal(photo.headers.get('cache-control'),'no-store'); assert.equal(photo.headers.get('x-content-type-options'),'nosniff'); assert.deepEqual(Buffer.from(await photo.arrayBuffer()),Buffer.alloc(10)); assert.equal(blocked.status,404);
});

integration("lets an administrator publish a consented pending review", async (t) => {
  const { base, client } = await withServer(t); const {rows:[admin]}=await client.query("INSERT INTO staff_account (email,password_hash,role) VALUES ('review-http-admin@test','hash','admin') RETURNING id"); const {rows:[customer]}=await client.query("INSERT INTO customer (full_name,phone) VALUES ('관리후기','01045454545') RETURNING id"); const {rows:[intake]}=await client.query("INSERT INTO intake (customer_id,status,intake_number,is_demo) VALUES ($1,'completed','INT-REV-MANAGE',false) RETURNING id",[customer.id]); const {rows:[estimate]}=await client.query("INSERT INTO estimate (intake_id,status,amount_krw) VALUES ($1,'accepted',1) RETURNING id",[intake.id]); const {rows:[booking]}=await client.query("INSERT INTO booking (estimate_id,status) VALUES ($1,'completed') RETURNING id",[estimate.id]); const {rows:[review]}=await client.query("INSERT INTO review (booking_id,rating,body,consented_for_publication,status) VALUES ($1,5,'관리대기',true,'pending') RETURNING id",[booking.id]);
  const response=await fetch(`${base}/api/v1/admin/reviews/${review.id}/status`,{method:'PATCH',headers:{cookie:`session=${await createSession(client,admin.id)}`,'content-type':'application/json'},body:JSON.stringify({status:'published',reason:'verified'})}); assert.equal(response.status,204);
});

integration("lets an administrator store a reply separately from the customer review", async (t) => {
  const { base, client } = await withServer(t); const {rows:[admin]}=await client.query("INSERT INTO staff_account (email,password_hash,role) VALUES ('reply-admin@test','hash','admin') RETURNING id"); const {rows:[customer]}=await client.query("INSERT INTO customer (full_name,phone) VALUES ('답변후기','01041414141') RETURNING id"); const {rows:[intake]}=await client.query("INSERT INTO intake (customer_id,status,intake_number,is_demo) VALUES ($1,'completed','INT-REV-REPLY',false) RETURNING id",[customer.id]); const {rows:[estimate]}=await client.query("INSERT INTO estimate (intake_id,status,amount_krw) VALUES ($1,'accepted',1) RETURNING id",[intake.id]); const {rows:[booking]}=await client.query("INSERT INTO booking (estimate_id,status) VALUES ($1,'completed') RETURNING id",[estimate.id]); const {rows:[review]}=await client.query("INSERT INTO review (booking_id,rating,body,consented_for_publication,status) VALUES ($1,5,'고객 원문',true,'pending') RETURNING id",[booking.id]);
  const cookie=`session=${await createSession(client,admin.id)}`; const response=await fetch(`${base}/api/v1/admin/reviews/${review.id}/reply`,{method:'PUT',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({body:'소중한 후기 감사합니다.'})}); const detailResponse=await fetch(`${base}/api/v1/admin/reviews/${review.id}`,{headers:{cookie}}); const detail=await detailResponse.json(); const {rows:[stored]}=await client.query('SELECT body FROM review_admin_reply WHERE review_id=$1',[review.id]); const {rows:[original]}=await client.query('SELECT body FROM review WHERE id=$1',[review.id]); assert.equal(response.status,204); assert.equal(detailResponse.status,200); assert.equal(detail.customer.phone,'01041414141'); assert.equal(detail.adminReply,'소중한 후기 감사합니다.'); assert.equal(stored.body,'소중한 후기 감사합니다.'); assert.equal(original.body,'고객 원문');
});

integration("issues an opaque review token for a completed booking", async (t) => {
  const { base, client } = await withServer(t); const {rows:[operator]}=await client.query("INSERT INTO staff_account (email,password_hash,role) VALUES ('review-token-operator@test','hash','operator') RETURNING id"); const {rows:[customer]}=await client.query("INSERT INTO customer (full_name,phone) VALUES ('후기발급','01056565656') RETURNING id"); const {rows:[intake]}=await client.query("INSERT INTO intake (customer_id,status,intake_number,is_demo) VALUES ($1,'completed','INT-REV-TOKEN',false) RETURNING id",[customer.id]); const {rows:[estimate]}=await client.query("INSERT INTO estimate (intake_id,status,amount_krw) VALUES ($1,'accepted',1) RETURNING id",[intake.id]); const {rows:[booking]}=await client.query("INSERT INTO booking (estimate_id,status) VALUES ($1,'completed') RETURNING id",[estimate.id]);
  const response=await fetch(`${base}/api/v1/admin/bookings/${booking.id}/review-token`,{method:'POST',headers:{cookie:`session=${await createSession(client,operator.id)}`}}); const body=await response.json(); assert.equal(response.status,201); assert.match(body.token,/^[A-Za-z0-9_-]{40,}$/); assert.equal(JSON.stringify(body).includes('booking'),false);
});

integration("lets staff revoke an issued review token", async (t) => {
  const { base, client } = await withServer(t); const {rows:[operator]}=await client.query("INSERT INTO staff_account (email,password_hash,role) VALUES ('review-token-revoke@test','hash','operator') RETURNING id"); const {rows:[customer]}=await client.query("INSERT INTO customer (full_name,phone) VALUES ('후기폐기','01078787878') RETURNING id"); const {rows:[intake]}=await client.query("INSERT INTO intake (customer_id,status,intake_number,is_demo) VALUES ($1,'completed','INT-REV-REVOKE',false) RETURNING id",[customer.id]); const {rows:[estimate]}=await client.query("INSERT INTO estimate (intake_id,status,amount_krw) VALUES ($1,'accepted',1) RETURNING id",[intake.id]); const {rows:[booking]}=await client.query("INSERT INTO booking (estimate_id,status) VALUES ($1,'completed') RETURNING id",[estimate.id]); const cookie=`session=${await createSession(client,operator.id)}`;
  const issued=await fetch(`${base}/api/v1/admin/bookings/${booking.id}/review-token`,{method:'POST',headers:{cookie}}); const {token}=await issued.json(); const response=await fetch(`${base}/api/v1/admin/review-tokens/${token}`,{method:'DELETE',headers:{cookie}}); const {rows:[row]}=await client.query('SELECT revoked_at FROM review_token WHERE booking_id=$1',[booking.id]); assert.equal(response.status,204); assert.ok(row.revoked_at);
});

integration("issues, resolves, reissues, and revokes a privacy-safe estimate link", async (t) => {
  const { base, client } = await withServer(t);
  const { rows: [operator] } = await client.query("INSERT INTO staff_account (email,password_hash,role) VALUES ('estimate-link-operator@test','hash','operator') RETURNING id");
  const { rows: [customer] } = await client.query("INSERT INTO customer (full_name,phone) VALUES ('견적링크고객','01010101212') RETURNING id");
  const { rows: [intake] } = await client.query("INSERT INTO intake (customer_id,status,intake_number,is_demo,move_type,origin_summary,destination_summary) VALUES ($1,'estimate_proposed','INT-ESTIMATE-LINK',false,'household','서울 마포구','경기 고양시') RETURNING id", [customer.id]);
  const { rows: [estimate] } = await client.query("INSERT INTO estimate (intake_id,status,amount_krw,version,is_mock,work_conditions) VALUES ($1,'accepted',345000,2,false,$2) RETURNING id", [intake.id, { crew: 3, note: '오전 방문' }]);
  const cookie = `session=${await createSession(client, operator.id)}`;

  const issued = await fetch(`${base}/api/v1/admin/estimates/${estimate.id}/access-tokens`, { method: 'POST', headers: { cookie } });
  const { token } = await issued.json();
  const resolved = await fetch(`${base}/api/v1/public/estimate-links/${token}`);
  const body = await resolved.json();
  const reissued = await fetch(`${base}/api/v1/admin/estimates/${estimate.id}/access-tokens`, { method: 'POST', headers: { cookie } });
  const { token: replacement } = await reissued.json();
  const stale = await fetch(`${base}/api/v1/public/estimate-links/${token}`);
  const active = await fetch(`${base}/api/v1/public/estimate-links/${replacement}`);
  const revoked = await fetch(`${base}/api/v1/admin/estimate-access-tokens/${replacement}`, { method: 'DELETE', headers: { cookie } });
  const inaccessible = await fetch(`${base}/api/v1/public/estimate-links/${replacement}`);

  assert.equal(issued.status, 201);
  assert.match(token, /^[A-Za-z0-9_-]{40,}$/);
  assert.equal(resolved.status, 200);
  assert.equal(resolved.headers.get('cache-control'), 'no-store');
  assert.deepEqual(body, { estimate: { status: 'accepted', amountKrw: 345000, version: 2, workConditions: { crew: 3, note: '오전 방문' } }, consultationStatus: 'estimate_proposed', move: { moveType: 'household', originSummary: '서울 마포구', destinationSummary: '경기 고양시' } });
  assert.equal(JSON.stringify(body).includes(String(estimate.id)), false);
  assert.equal(JSON.stringify(body).includes('01010101212'), false);
  assert.equal(reissued.status, 201);
  assert.notEqual(replacement, token);
  assert.equal(stale.status, 404);
  assert.equal(active.status, 200);
  assert.equal(revoked.status, 204);
  assert.equal(inaccessible.status, 404);
});

integration("lists pending reviews for an authenticated administrator", async (t) => {
  const { base, client } = await withServer(t); const {rows:[admin]}=await client.query("INSERT INTO staff_account (email,password_hash,role) VALUES ('review-list-admin@test','hash','admin') RETURNING id"); const {rows:[customer]}=await client.query("INSERT INTO customer (full_name,phone) VALUES ('검수후기','01067676767') RETURNING id"); const {rows:[intake]}=await client.query("INSERT INTO intake (customer_id,status,intake_number,is_demo) VALUES ($1,'completed','INT-REV-LIST',false) RETURNING id",[customer.id]); const {rows:[estimate]}=await client.query("INSERT INTO estimate (intake_id,status,amount_krw) VALUES ($1,'accepted',1) RETURNING id",[intake.id]); const {rows:[booking]}=await client.query("INSERT INTO booking (estimate_id,status) VALUES ($1,'completed') RETURNING id",[estimate.id]); const {rows:[review]}=await client.query("INSERT INTO review (booking_id,rating,body,consented_for_publication,status) VALUES ($1,4,'검수할 후기',true,'pending') RETURNING id",[booking.id]);
  const cookie=`session=${await createSession(client,admin.id)}`; const response=await fetch(`${base}/api/v1/admin/reviews?status=pending&query=검수후기&minRating=4&maxRating=4`,{headers:{cookie}}); const body=await response.json(); const excluded=await fetch(`${base}/api/v1/admin/reviews?status=pending&minRating=5`,{headers:{cookie}}); const excludedBody=await excluded.json(); assert.equal(response.status,200); assert.deepEqual(body,[{id:review.id,rating:4,body:'검수할 후기',status:'pending',consentedForPublication:true}]); assert.deepEqual(excludedBody,[]);
});

integration("saves a versioned featured review list for public display", async (t) => {
  const { base, client } = await withServer(t); const {rows:[admin]}=await client.query("INSERT INTO staff_account (email,password_hash,role) VALUES ('featured-http-admin@test','hash','admin') RETURNING id"); const {rows:[customer]}=await client.query("INSERT INTO customer (full_name,phone) VALUES ('추천공개','01011112222') RETURNING id"); const {rows:[intake]}=await client.query("INSERT INTO intake (customer_id,status,intake_number,is_demo,move_type,origin_summary) VALUES ($1,'completed','INT-FEATURED-HTTP',false,'household','서울 종로구') RETURNING id",[customer.id]); const {rows:[estimate]}=await client.query("INSERT INTO estimate (intake_id,status,amount_krw) VALUES ($1,'accepted',1) RETURNING id",[intake.id]); const {rows:[booking]}=await client.query("INSERT INTO booking (estimate_id,status) VALUES ($1,'completed') RETURNING id",[estimate.id]); const {rows:[review]}=await client.query("INSERT INTO review (booking_id,rating,body,consented_for_publication,status) VALUES ($1,5,'추천 공개',true,'published') RETURNING id",[booking.id]); const cookie=`session=${await createSession(client,admin.id)}`;
  const save=await fetch(`${base}/api/v1/admin/reviews/featured`,{method:'PUT',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({reviewIds:[review.id],version:0})}); const saved=await save.json(); const configurationResponse=await fetch(`${base}/api/v1/admin/reviews/featured`,{headers:{cookie}}); const configuration=await configurationResponse.json(); const publicResponse=await fetch(`${base}/api/v1/public/reviews/featured`); const featured=await publicResponse.json(); assert.deepEqual(saved,{version:1}); assert.deepEqual(configuration,{version:1,reviewIds:[review.id]}); assert.equal(publicResponse.status,200); assert.equal(featured[0].body,'추천 공개');
});

integration("creates an HttpOnly session only for valid staff credentials", async (t) => {
  const { base, client } = await withServer(t);
  const passwordHash = await hashPassword("correct horse battery staple");
  await client.query(
    "INSERT INTO staff_account (email, password_hash, role) VALUES ($1, $2, $3)",
    ["login@example.test", passwordHash, "admin"],
  );

  const success = await fetch(`${base}/api/v1/admin/sessions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "login@example.test", password: "correct horse battery staple" }),
  });
  const failure = await fetch(`${base}/api/v1/admin/sessions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "login@example.test", password: "wrong password" }),
  });
  const body = await success.json();

  assert.equal(success.status, 201);
  assert.match(success.headers.get("set-cookie"), /session=.*HttpOnly.*SameSite=Strict/);
  assert.deepEqual(body.staff, { email: "login@example.test", role: "admin" });
  assert.equal(JSON.stringify(body).includes("password"), false);
  assert.equal(failure.status, 401);
});

integration("invalidates the current session on logout", async (t) => {
  const { base, client } = await withServer(t);
  const passwordHash = await hashPassword("correct horse battery staple");
  await client.query(
    "INSERT INTO staff_account (email, password_hash, role) VALUES ($1, $2, $3)",
    ["logout@example.test", passwordHash, "admin"],
  );
  const login = await fetch(`${base}/api/v1/admin/sessions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "logout@example.test", password: "correct horse battery staple" }),
  });
  const cookie = login.headers.get("set-cookie").split(";")[0];

  const logout = await fetch(`${base}/api/v1/admin/sessions`, {
    method: "DELETE",
    headers: { cookie },
  });
  const afterLogout = await fetch(`${base}/api/v1/admin/staff`, { headers: { cookie } });

  assert.equal(logout.status, 204);
  assert.equal(afterLogout.status, 401);
});

integration("lets an administrator disable a staff account with an audit record", async (t) => {
  const { base, client } = await withServer(t);
  const { rows } = await client.query(
    `INSERT INTO staff_account (email, password_hash, role)
     VALUES ($1, $2, $3), ($4, $5, $6)
     RETURNING id, role`,
    ["admin-disable@example.test", "hash", "admin", "target@example.test", "hash", "operator"],
  );
  const admin = rows.find((staff) => staff.role === "admin");
  const target = rows.find((staff) => staff.role === "operator");
  const adminToken = await createSession(client, admin.id);
  const targetToken = await createSession(client, target.id);

  const response = await fetch(`${base}/api/v1/admin/staff/${target.id}/deactivate`, {
    method: "PATCH",
    headers: { cookie: `session=${adminToken}`, "content-type": "application/json" },
    body: JSON.stringify({ reason: "offboarded" }),
  });
  const audit = await client.query(
    "SELECT actor_staff_account_id, action, entity_id, reason FROM audit_event",
  );

  assert.equal(response.status, 204);
  assert.equal(await findActiveSession(client, targetToken), null);
  assert.deepEqual(audit.rows, [{
    actor_staff_account_id: admin.id,
    action: "staff.disabled",
    entity_id: target.id,
    reason: "offboarded",
  }]);
});

integration("allows only administrators to read audit events and redacts phone values", async (t) => {
  const { base, client } = await withServer(t); const {rows:[admin]}=await client.query("INSERT INTO staff_account (email,password_hash,role) VALUES ('audit-admin@test','hash','admin') RETURNING id"); const {rows:[operator]}=await client.query("INSERT INTO staff_account (email,password_hash,role) VALUES ('audit-operator@test','hash','operator') RETURNING id"); await client.query("INSERT INTO audit_event (actor_staff_account_id,action,entity_type,entity_id,after_data) VALUES ($1,'customer.changed','customer',1,$2)",[admin.id,{phone:'01012345678',status:'changed'}]);
  const adminResponse=await fetch(`${base}/api/v1/admin/audit-events?action=customer.changed`,{headers:{cookie:`session=${await createSession(client,admin.id)}`}}); const body=await adminResponse.json(); const operatorResponse=await fetch(`${base}/api/v1/admin/audit-events`,{headers:{cookie:`session=${await createSession(client,operator.id)}`}}); assert.equal(adminResponse.status,200); assert.equal(body[0].after.status,'changed'); assert.equal(JSON.stringify(body).includes('01012345678'),false); assert.equal(operatorResponse.status,403);
});

integration("lets an administrator change a staff role with an audit record", async (t) => {
  const { base, client } = await withServer(t);
  const { rows } = await client.query(
    `INSERT INTO staff_account (email, password_hash, role)
     VALUES ($1, $2, $3), ($4, $5, $6)
     RETURNING id, role`,
    ["admin-role@example.test", "hash", "admin", "target-role@example.test", "hash", "operator"],
  );
  const admin = rows.find((staff) => staff.role === "admin");
  const target = rows.find((staff) => staff.role === "operator");
  const adminToken = await createSession(client, admin.id);

  const response = await fetch(`${base}/api/v1/admin/staff/${target.id}/role`, {
    method: "PATCH",
    headers: { cookie: `session=${adminToken}`, "content-type": "application/json" },
    body: JSON.stringify({ role: "admin", reason: "promoted" }),
  });
  const role = await client.query("SELECT role FROM staff_account WHERE id = $1", [target.id]);
  const audit = await client.query("SELECT action, reason, before_data, after_data FROM audit_event");

  assert.equal(response.status, 204);
  assert.equal(role.rows[0].role, "admin");
  assert.deepEqual(audit.rows, [{
    action: "staff.role_changed",
    reason: "promoted",
    before_data: { role: "operator" },
    after_data: { role: "admin" },
  }]);
});
