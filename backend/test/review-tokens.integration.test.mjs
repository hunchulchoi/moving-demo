import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { createReviewAttachmentUpload, getPublicReviewAttachment, issueReviewToken, listPublicReviews, resolveReviewToken, revokeReviewToken, submitReview, updateReviewStatus } from "../src/reviews.mjs";
import { runMigrations } from "../src/migrate.mjs";
const integration = process.env.RUN_DB_INTEGRATION === "1" ? test : test.skip;
const line = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../../../..", ".env"), "utf8").split(/\r?\n/).find((v) => v.startsWith("DATABASE_URL="));
const databaseUrl = process.env.TEST_DATABASE_URL || line?.slice(13).replace(/^"|"$/g, "");
integration("issues an opaque token only for a completed booking and rejects it after revocation", async (t) => {
  const schema=`backend_test_${randomUUID().replaceAll("-","")}`; const client=new pg.Client({connectionString:databaseUrl}); await client.connect(); await client.query(`CREATE SCHEMA "${schema}"`); await client.query(`SET search_path TO "${schema}"`); await runMigrations(client); t.after(async()=>{await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); await client.end();});
  const {rows:[customer]}=await client.query("INSERT INTO customer (full_name, phone) VALUES ('후기 고객','01012341234') RETURNING id");
  const {rows:[intake]}=await client.query("INSERT INTO intake (customer_id,status,intake_number,is_demo) VALUES ($1,'completed','INT-REV-1',false) RETURNING id",[customer.id]);
  const {rows:[estimate]}=await client.query("INSERT INTO estimate (intake_id,status,amount_krw) VALUES ($1,'accepted',1000) RETURNING id",[intake.id]);
  const {rows:[booking]}=await client.query("INSERT INTO booking (estimate_id,status) VALUES ($1,'completed') RETURNING id",[estimate.id]);
  const token=await issueReviewToken(client,booking.id,{actorStaffAccountId:null});
  assert.equal((await resolveReviewToken(client,token)).bookingId,booking.id);
  await revokeReviewToken(client,token);
  assert.equal(await resolveReviewToken(client,token),null);
});

integration("creates one pending review from a valid token and preserves publication consent", async (t) => {
  const schema=`backend_test_${randomUUID().replaceAll("-","")}`; const client=new pg.Client({connectionString:databaseUrl}); await client.connect(); await client.query(`CREATE SCHEMA "${schema}"`); await client.query(`SET search_path TO "${schema}"`); await runMigrations(client); t.after(async()=>{await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); await client.end();});
  const {rows:[customer]}=await client.query("INSERT INTO customer (full_name, phone) VALUES ('제출 고객','01043214321') RETURNING id"); const {rows:[intake]}=await client.query("INSERT INTO intake (customer_id,status,intake_number,is_demo) VALUES ($1,'completed','INT-REV-2',false) RETURNING id",[customer.id]); const {rows:[estimate]}=await client.query("INSERT INTO estimate (intake_id,status,amount_krw) VALUES ($1,'accepted',1000) RETURNING id",[intake.id]); const {rows:[booking]}=await client.query("INSERT INTO booking (estimate_id,status) VALUES ($1,'completed') RETURNING id",[estimate.id]);
  const token=await issueReviewToken(client,booking.id,{actorStaffAccountId:null}); const review=await submitReview(client,token,{rating:5,body:'친절했습니다',consentedForPublication:true});
  await assert.rejects(submitReview(client,token,{rating:5,body:'중복',consentedForPublication:true}),(error)=>error.code==='review_exists');
  assert.deepEqual(review,{status:'pending'}); const stored=await client.query("SELECT rating, body, consented_for_publication, status FROM review"); assert.deepEqual(stored.rows,[{rating:5,body:'친절했습니다',consented_for_publication:true,status:'pending'}]);
});

integration("links a token-authorized optional review photo only when that review is submitted", async (t) => {
  const schema=`backend_test_${randomUUID().replaceAll("-","")}`; const client=new pg.Client({connectionString:databaseUrl}); await client.connect(); await client.query(`CREATE SCHEMA "${schema}"`); await client.query(`SET search_path TO "${schema}"`); await runMigrations(client); t.after(async()=>{await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); await client.end();});
  const {rows:[customer]}=await client.query("INSERT INTO customer (full_name, phone) VALUES ('사진 고객','01012344321') RETURNING id"); const {rows:[intake]}=await client.query("INSERT INTO intake (customer_id,status,intake_number,is_demo) VALUES ($1,'completed','INT-REV-PHOTO',false) RETURNING id",[customer.id]); const {rows:[estimate]}=await client.query("INSERT INTO estimate (intake_id,status,amount_krw) VALUES ($1,'accepted',1000) RETURNING id",[intake.id]); const {rows:[booking]}=await client.query("INSERT INTO booking (estimate_id,status) VALUES ($1,'completed') RETURNING id",[estimate.id]);
  const token=await issueReviewToken(client,booking.id,{actorStaffAccountId:null}); const attachment=await createReviewAttachmentUpload(client,token,{contentType:'image/jpeg',byteSize:42,checksumSha256:'a'.repeat(64)},{bucket:'moving-private'}); const before=await client.query("SELECT entity_type FROM attachment WHERE id=$1",[attachment.id]); await submitReview(client,token,{rating:5,body:'사진 후기',consentedForPublication:true,attachmentIds:[attachment.id]}); const {rows:[review]}=await client.query("SELECT id FROM review"); const linked=await client.query("SELECT a.entity_type, a.entity_id FROM attachment a JOIN review_attachment ra ON ra.attachment_id=a.id WHERE ra.review_id=$1",[review.id]);
  assert.equal(before.rows[0].entity_type,'review_token'); assert.deepEqual(linked.rows,[{entity_type:'review',entity_id:review.id}]);
});

integration("resolves a review photo only after consented publication", async (t) => {
  const schema=`backend_test_${randomUUID().replaceAll("-","")}`; const client=new pg.Client({connectionString:databaseUrl}); await client.connect(); await client.query(`CREATE SCHEMA "${schema}"`); await client.query(`SET search_path TO "${schema}"`); await runMigrations(client); t.after(async()=>{await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); await client.end();});
  const {rows:[customer]}=await client.query("INSERT INTO customer (full_name, phone) VALUES ('공개 사진','01012121212') RETURNING id"); const {rows:[intake]}=await client.query("INSERT INTO intake (customer_id,status,intake_number,is_demo) VALUES ($1,'completed','INT-REV-PHOTO-PUBLIC',false) RETURNING id",[customer.id]); const {rows:[estimate]}=await client.query("INSERT INTO estimate (intake_id,status,amount_krw) VALUES ($1,'accepted',1000) RETURNING id",[intake.id]); const {rows:[booking]}=await client.query("INSERT INTO booking (estimate_id,status) VALUES ($1,'completed') RETURNING id",[estimate.id]); const {rows:[admin]}=await client.query("INSERT INTO staff_account (email,password_hash,role) VALUES ('photo-admin@test','hash','admin') RETURNING id");
  const token=await issueReviewToken(client,booking.id,{actorStaffAccountId:admin.id}); const attachment=await createReviewAttachmentUpload(client,token,{contentType:'image/jpeg',byteSize:42,checksumSha256:'b'.repeat(64)},{bucket:'moving-private'}); await submitReview(client,token,{rating:5,body:'사진 공개',consentedForPublication:true,attachmentIds:[attachment.id]}); const {rows:[review]}=await client.query("SELECT id FROM review"); assert.equal(await getPublicReviewAttachment(client,review.id,attachment.id),null); await updateReviewStatus(client,review.id,{status:'published',reason:'verified'},{actorStaffAccountId:admin.id}); const photo=await getPublicReviewAttachment(client,review.id,attachment.id);
  assert.deepEqual(photo,{bucket:'moving-private',objectKey:attachment.objectKey,contentType:'image/jpeg'});
});

integration("lists only consented published reviews without contact data", async (t) => {
  const schema=`backend_test_${randomUUID().replaceAll("-","")}`; const client=new pg.Client({connectionString:databaseUrl}); await client.connect(); await client.query(`CREATE SCHEMA "${schema}"`); await client.query(`SET search_path TO "${schema}"`); await runMigrations(client); t.after(async()=>{await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); await client.end();});
  const {rows:[customer]}=await client.query("INSERT INTO customer (full_name, phone) VALUES ('홍길동','01099998888') RETURNING id"); const {rows:[intake]}=await client.query("INSERT INTO intake (customer_id,status,intake_number,is_demo,move_type,origin_summary) VALUES ($1,'completed','INT-PUB-1',false,'household','서울 강남구') RETURNING id",[customer.id]); const {rows:[estimate]}=await client.query("INSERT INTO estimate (intake_id,status,amount_krw) VALUES ($1,'accepted',1000) RETURNING id",[intake.id]); const {rows:[booking]}=await client.query("INSERT INTO booking (estimate_id,status) VALUES ($1,'completed') RETURNING id",[estimate.id]);
  await client.query("INSERT INTO review (booking_id,rating,body,consented_for_publication,status) VALUES ($1,5,'공개 후기',true,'published')",[booking.id]);
  const reviews=await listPublicReviews(client); assert.deepEqual(reviews,[{rating:5,body:'공개 후기',customerName:'홍*동',moveType:'household',originSummary:'서울 강남구'}]); assert.equal(JSON.stringify(reviews).includes('01099998888'),false);
});

integration("records an administrator review publication decision with a reason", async (t) => {
  const schema=`backend_test_${randomUUID().replaceAll("-","")}`; const client=new pg.Client({connectionString:databaseUrl}); await client.connect(); await client.query(`CREATE SCHEMA "${schema}"`); await client.query(`SET search_path TO "${schema}"`); await runMigrations(client); t.after(async()=>{await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); await client.end();});
  const {rows:[admin]}=await client.query("INSERT INTO staff_account (email,password_hash,role) VALUES ('review-admin@test','hash','admin') RETURNING id"); const {rows:[customer]}=await client.query("INSERT INTO customer (full_name,phone) VALUES ('승인고객','01022221111') RETURNING id"); const {rows:[intake]}=await client.query("INSERT INTO intake (customer_id,status,intake_number,is_demo) VALUES ($1,'completed','INT-REV-ADMIN',false) RETURNING id",[customer.id]); const {rows:[estimate]}=await client.query("INSERT INTO estimate (intake_id,status,amount_krw) VALUES ($1,'accepted',1) RETURNING id",[intake.id]); const {rows:[booking]}=await client.query("INSERT INTO booking (estimate_id,status) VALUES ($1,'completed') RETURNING id",[estimate.id]); const {rows:[review]}=await client.query("INSERT INTO review (booking_id,rating,body,consented_for_publication,status) VALUES ($1,5,'승인대기',true,'pending') RETURNING id",[booking.id]);
  await updateReviewStatus(client,review.id,{status:'published',reason:'consent verified'},{actorStaffAccountId:admin.id}); const audit=await client.query("SELECT action,reason FROM audit_event"); assert.deepEqual(audit.rows,[{action:'review.status_changed',reason:'consent verified'}]);
});
