import http from "node:http";
import { randomBytes, randomUUID } from "node:crypto";
import { verifyPassword } from "./auth/passwords.mjs";
import { changeStaffRole, createSession, disableStaffAccount, findActiveSession, invalidateSession } from "./auth/sessions.mjs";
import { addConsultationNote, assignIntake, createManualIntake, getAdminIntake, listAdminIntakes, transitionIntakeStatus } from "./admin-intakes.mjs";
import { createBookingFromEstimate, createEstimateVersion, issueEstimateAccessToken, listEstimateVersions, resolveEstimateAccessToken, revokeEstimateAccessToken } from "./estimates.mjs";
import { confirmAttachmentUpload, createAttachment, deleteDraftAttachment, getPrivateStaffAttachment, toPublicAttachment } from "./storage/attachments.mjs";
import { addTeamMember, addTeamUnavailability, addVehicleUnavailability, createTeam, createVehicle, getTeam, removeTeamMember, setTeamAvailability, setVehicleAvailability } from "./resources.mjs";
import { scheduleBooking, transitionBookingStatus } from "./scheduling.mjs";
import { listCalendarEvents } from "./calendar.mjs";
import { analyticsCsv, getAnalytics } from "./analytics.mjs";
import { getDashboard } from "./dashboard.mjs";
import { addFieldMeasurement, createFieldRecord, deleteFieldMeasurement, getFieldRecordDetail, listFieldWork, submitFieldRecord, updateFieldMeasurement, updateFieldRecord } from "./field-records.mjs";
import { createCompletionReport, getCompletionReport, resolveCompletionFollowUp, submitCompletionReport, updateCompletionReport } from "./completion-reports.mjs";
import { listAuditEvents } from "./audit-events.mjs";
import { canConfirmReviewAttachmentUpload, createReviewAttachmentUpload, getAdminReviewDetail, getFeaturedReviewConfiguration, getFeaturedReviews, getPublicReviewAttachment, getPublicReviewDetail, issueReviewToken, listAdminReviews, listPublicReviews, replaceFeaturedReviews, revokeReviewToken, submitReview, updateReviewStatus, upsertAdminReviewReply, withdrawReviewPublicationConsent } from "./reviews.mjs";
import { createPublicIntake } from "./intakes.mjs";
import { createCustomerOAuthSession, findCustomerOAuthSession, invalidateCustomerOAuthSession, linkCustomerOAuthIdentity, upsertKakaoIdentity } from "./auth/customer-oauth-sessions.mjs";
import { shortTermBaseAt, toKmaGrid } from "./weather/kma-client.mjs";

function sendJson(response, status, body, headers = {}) {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", ...headers });
  response.end(JSON.stringify(body));
}

function sessionToken(cookieHeader) {
  if (!cookieHeader) return null;
  const cookie = cookieHeader.split(";").find((part) => part.trim().startsWith("session="));
  return cookie ? decodeURIComponent(cookie.trim().slice("session=".length)) : null;
}

function cookieValue(cookieHeader, name) {
  if (!cookieHeader) return null;
  const cookie = cookieHeader.split(";").find((part) => part.trim().startsWith(`${name}=`));
  return cookie ? decodeURIComponent(cookie.trim().slice(name.length + 1)) : null;
}

function redirect(response, location, headers = {}) {
  response.writeHead(302, { location, ...headers });
  response.end();
}

function oauthReturnUrl(value, outcome) {
  const url = new URL(value || "/", "http://127.0.0.1");
  url.searchParams.set("kakao", outcome);
  return url.pathname + url.search + url.hash;
}

async function handleKakaoLoginStart(response, kakaoOAuth) {
  if (!kakaoOAuth) { sendJson(response, 503, { error: { code: "oauth_unavailable" } }); return; }
  const state = randomBytes(32).toString("base64url");
  redirect(response, kakaoOAuth.authorizationUrl({ state }), {
    "set-cookie": `kakao_oauth_state=${state}; HttpOnly; SameSite=Lax; Path=/api/v1/auth/kakao/callback; Max-Age=600`,
    "cache-control": "no-store",
  });
}

async function handleKakaoLoginCallback(request, response, client, url, kakaoOAuth, successRedirectUrl) {
  const state = cookieValue(request.headers.cookie, "kakao_oauth_state");
  const code = url.searchParams.get("code");
  const clearState = "kakao_oauth_state=; HttpOnly; SameSite=Lax; Path=/api/v1/auth/kakao/callback; Max-Age=0";
  if (!kakaoOAuth || !state || state !== url.searchParams.get("state") || !code) {
    redirect(response, oauthReturnUrl(successRedirectUrl, "failed"), { "set-cookie": clearState, "cache-control": "no-store" });
    return;
  }
  try {
    const profile = await kakaoOAuth.authenticate({ code });
    const identity = await upsertKakaoIdentity(client, profile);
    const token = await createCustomerOAuthSession(client, identity.id);
    redirect(response, oauthReturnUrl(successRedirectUrl, "success"), {
      "set-cookie": [`${clearState}`, `customer_session=${token}; HttpOnly; SameSite=Lax; Path=/api/v1; Max-Age=28800`],
      "cache-control": "no-store",
    });
  } catch {
    redirect(response, oauthReturnUrl(successRedirectUrl, "failed"), { "set-cookie": clearState, "cache-control": "no-store" });
  }
}

async function handleCustomerOAuthSession(request, response, client) {
  const identity = await findCustomerOAuthSession(client, cookieValue(request.headers.cookie, "customer_session"));
  if (!identity) { sendJson(response, 401, { error: { code: "unauthenticated" } }, { "cache-control": "no-store" }); return; }
  sendJson(response, 200, { provider: identity.provider, nickname: identity.nickname, customerLinked: Boolean(identity.customer_id) }, { "cache-control": "no-store" });
}

async function handleCustomerOAuthLogout(request, response, client) {
  await invalidateCustomerOAuthSession(client, cookieValue(request.headers.cookie, "customer_session"));
  response.writeHead(204, { "set-cookie": "customer_session=; HttpOnly; SameSite=Lax; Path=/api/v1; Max-Age=0", "cache-control": "no-store" });
  response.end();
}

async function handleCustomerOAuthLink(request, response, client) {
  const identity = await findCustomerOAuthSession(client, cookieValue(request.headers.cookie, "customer_session"));
  if (!identity) { sendJson(response, 401, { error: { code: "unauthenticated" } }, { "cache-control": "no-store" }); return; }
  try { sendJson(response, 200, await linkCustomerOAuthIdentity(client, identity.id, (await readJson(request)).phone), { "cache-control": "no-store" }); }
  catch (error) { sendJson(response, error.code === "customer_not_found" ? 404 : error.code === "customer_already_linked" ? 409 : 422, { error: { code: error.code ?? "validation_error" } }, { "cache-control": "no-store" }); }
}

async function handleAdminWeather(request, response, client, url, weatherClient) {
  const session = await requireStaff(request, response, client); if (!session) return;
  if (!weatherClient) { sendJson(response, 503, { error: { code: "weather_unavailable" } }); return; }
  try {
    const hasGrid = url.searchParams.has("nx") || url.searchParams.has("ny");
    const grid = hasGrid ? { nx: Number(url.searchParams.get("nx")), ny: Number(url.searchParams.get("ny")) } : toKmaGrid({ longitude: Number(url.searchParams.get("longitude")), latitude: Number(url.searchParams.get("latitude")) });
    const base = url.searchParams.has("baseDate") || url.searchParams.has("baseTime") ? { baseDate: url.searchParams.get("baseDate"), baseTime: url.searchParams.get("baseTime") } : shortTermBaseAt();
    const conditions = await weatherClient.getConditions({ ...grid, ...base, warningRegion: url.searchParams.get("warningRegion") });
    sendJson(response, 200, conditions, { "cache-control": "no-store" });
  } catch (error) {
    sendJson(response, error.code === "weather_validation_error" ? 422 : 502, { error: { code: error.code === "weather_validation_error" ? error.code : "weather_unavailable" } });
  }
}

async function readJson(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

async function handlePublicIntake(request, response, client) {
  const idempotencyKey = request.headers["idempotency-key"];
  if (typeof idempotencyKey !== "string" || !idempotencyKey) {
    sendJson(response, 422, { error: { code: "validation_error", fields: { idempotencyKey: "required" } } });
    return;
  }
  const intake = await createPublicIntake(client, await readJson(request), { idempotencyKey });
  sendJson(response, 201, intake);
}

async function handleLogin(request, response, client) {
  const body = await readJson(request);
  if (typeof body.email !== "string" || typeof body.password !== "string") {
    sendJson(response, 401, { error: { code: "invalid_credentials" } });
    return;
  }
  const { rows: [staff] } = await client.query(
    `SELECT id, email, password_hash, role
       FROM staff_account
      WHERE email = $1 AND is_active = true`,
    [body.email],
  );
  if (!staff || !(await verifyPassword(body.password, staff.password_hash))) {
    sendJson(response, 401, { error: { code: "invalid_credentials" } });
    return;
  }
  const token = await createSession(client, staff.id);
  sendJson(response, 201, { staff: { email: staff.email, role: staff.role } }, {
    "set-cookie": `session=${token}; HttpOnly; SameSite=Strict; Path=/api/v1/admin; Max-Age=28800`,
  });
}

async function handleLogout(request, response, client) {
  await invalidateSession(client, sessionToken(request.headers.cookie));
  response.writeHead(204, {
    "set-cookie": "session=; HttpOnly; SameSite=Strict; Path=/api/v1/admin; Max-Age=0",
  });
  response.end();
}

async function handleStaffDeactivate(request, response, client, staffAccountId) {
  const session = await findActiveSession(client, sessionToken(request.headers.cookie));
  if (!session) {
    sendJson(response, 401, { error: { code: "unauthenticated" } });
    return;
  }
  if (session.role !== "admin") {
    sendJson(response, 403, { error: { code: "forbidden" } });
    return;
  }
  const body = await readJson(request);
  if (typeof body.reason !== "string" || !body.reason.trim()) {
    sendJson(response, 422, { error: { code: "validation_error", fields: { reason: "required" } } });
    return;
  }
  await disableStaffAccount(client, staffAccountId, {
    actorStaffAccountId: session.staffAccountId,
    reason: body.reason.trim(),
  });
  response.writeHead(204);
  response.end();
}

async function handleStaffRoleChange(request, response, client, staffAccountId) {
  const session = await findActiveSession(client, sessionToken(request.headers.cookie));
  if (!session) {
    sendJson(response, 401, { error: { code: "unauthenticated" } });
    return;
  }
  if (session.role !== "admin") {
    sendJson(response, 403, { error: { code: "forbidden" } });
    return;
  }
  const body = await readJson(request);
  if (!["admin", "operator"].includes(body.role) || typeof body.reason !== "string" || !body.reason.trim()) {
    sendJson(response, 422, { error: { code: "validation_error" } });
    return;
  }
  await changeStaffRole(client, staffAccountId, {
    actorStaffAccountId: session.staffAccountId,
    role: body.role,
    reason: body.reason.trim(),
  });
  response.writeHead(204);
  response.end();
}

async function handleStaffList(request, response, client) {
  const session = await findActiveSession(client, sessionToken(request.headers.cookie));
  if (!session) {
    sendJson(response, 401, { error: { code: "unauthenticated" } });
    return;
  }
  if (session.role !== "admin") {
    sendJson(response, 403, { error: { code: "forbidden" } });
    return;
  }

  const { rows } = await client.query(
    "SELECT id, email, role, is_active FROM staff_account ORDER BY id",
  );
  sendJson(response, 200, {
    staff: rows.map((staff) => ({
      id: staff.id,
      email: staff.email,
      role: staff.role,
      isActive: staff.is_active,
    })),
  });
}

async function handleAdminIntakeList(request, response, client, url) {
  const session = await findActiveSession(client, sessionToken(request.headers.cookie));
  if (!session) {
    sendJson(response, 401, { error: { code: "unauthenticated" } });
    return;
  }
  const intakes = await listAdminIntakes(client, {
    query: url.searchParams.get("query") ?? undefined,
    status: url.searchParams.get("status") ?? undefined,
    assigneeId: Number(url.searchParams.get("assigneeId")),
    from: url.searchParams.get("from") ?? undefined,
    to: url.searchParams.get("to") ?? undefined,
    page: Number(url.searchParams.get("page")),
    pageSize: Number(url.searchParams.get("pageSize")),
    maskContacts: true,
  });
  sendJson(response, 200, intakes);
}

async function handleManualIntake(request, response, client) {
  const session = await findActiveSession(client, sessionToken(request.headers.cookie));
  if (!session) {
    sendJson(response, 401, { error: { code: "unauthenticated" } });
    return;
  }
  const intake = await createManualIntake(client, await readJson(request), {
    actorStaffAccountId: session.staffAccountId,
  });
  sendJson(response, 201, intake);
}

async function handleIntakeStatusChange(request, response, client, intakeId) {
  const session = await findActiveSession(client, sessionToken(request.headers.cookie));
  if (!session) {
    sendJson(response, 401, { error: { code: "unauthenticated" } });
    return;
  }
  const intake = await transitionIntakeStatus(client, intakeId, await readJson(request), {
    actorStaffAccountId: session.staffAccountId,
  });
  sendJson(response, 200, intake);
}

async function requireStaff(request, response, client) {
  const session = await findActiveSession(client, sessionToken(request.headers.cookie));
  if (!session) { sendJson(response, 401, { error: { code: "unauthenticated" } }); return null; }
  return session;
}

async function requireAdmin(request, response, client) {
  const session = await requireStaff(request, response, client); if (!session) return null;
  if (session.role !== 'admin') { sendJson(response, 403, { error: { code: 'forbidden' } }); return null; }
  return session;
}

async function handleTeamCreate(request, response, client) { const session = await requireAdmin(request, response, client); if (!session) return; sendJson(response, 201, await createTeam(client, await readJson(request))); }
async function handleTeamDetail(request,response,client,teamId){const session=await requireAdmin(request,response,client);if(!session)return;const team=await getTeam(client,teamId);if(!team){sendJson(response,404,{error:{code:'not_found'}});return;}sendJson(response,200,team);}
async function handleTeamMemberAdd(request,response,client,teamId){const session=await requireAdmin(request,response,client);if(!session)return;sendJson(response,201,await addTeamMember(client,teamId,await readJson(request)));}
async function handleTeamMemberRemove(request,response,client,teamId,staffAccountId){const session=await requireAdmin(request,response,client);if(!session)return;await removeTeamMember(client,teamId,staffAccountId);response.writeHead(204);response.end();}
async function handleVehicleCreate(request, response, client) { const session = await requireAdmin(request, response, client); if (!session) return; sendJson(response, 201, await createVehicle(client, await readJson(request))); }
async function handleTeamUnavailability(request, response, client, teamId) { const session = await requireAdmin(request, response, client); if (!session) return; sendJson(response, 201, await addTeamUnavailability(client, teamId, await readJson(request))); }
async function handleVehicleUnavailability(request, response, client, vehicleId) { const session = await requireAdmin(request, response, client); if (!session) return; sendJson(response, 201, await addVehicleUnavailability(client, vehicleId, await readJson(request))); }
async function handleTeamAvailability(request,response,client,teamId){const session=await requireAdmin(request,response,client);if(!session)return;sendJson(response,200,await setTeamAvailability(client,teamId,await readJson(request),{actorStaffAccountId:session.staffAccountId}));}
async function handleVehicleAvailability(request,response,client,vehicleId){const session=await requireAdmin(request,response,client);if(!session)return;sendJson(response,200,await setVehicleAvailability(client,vehicleId,await readJson(request),{actorStaffAccountId:session.staffAccountId}));}
async function handleBookingSchedule(request, response, client, bookingId) { const session = await requireStaff(request, response, client); if (!session) return; sendJson(response, 200, await scheduleBooking(client, bookingId, await readJson(request), { actorStaffAccountId: session.staffAccountId })); }
async function handleBookingStatus(request, response, client, bookingId) { const session = await requireStaff(request, response, client); if (!session) return; sendJson(response, 200, await transitionBookingStatus(client, bookingId, await readJson(request), { actorStaffAccountId: session.staffAccountId })); }
async function handleCalendar(request,response,client,url){const session=await requireStaff(request,response,client);if(!session)return;sendJson(response,200,await listCalendarEvents(client,{from:url.searchParams.get('from'),to:url.searchParams.get('to'),teamId:url.searchParams.get('teamId')??undefined,assigneeId:url.searchParams.get('assigneeId')??undefined}));}
async function handleAnalytics(request, response, client, url) { const session = await requireStaff(request, response, client); if (!session) return; sendJson(response, 200, await getAnalytics(client, { from: url.searchParams.get('from'), to: url.searchParams.get('to') })); }
async function handleDashboard(request, response, client, url) { const session = await requireStaff(request, response, client); if (!session) return; sendJson(response, 200, await getDashboard(client, { date: url.searchParams.get('date'), from: url.searchParams.get('from'), to: url.searchParams.get('to') })); }
async function handleAnalyticsCsv(request, response, client, url) { const session = await requireStaff(request, response, client); if (!session) return; const analytics = await getAnalytics(client, { from: url.searchParams.get('from'), to: url.searchParams.get('to') }); response.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="analytics.csv"' }); response.end(analyticsCsv(analytics)); }
async function handleFieldRecordCreate(request,response,client){const session=await requireStaff(request,response,client);if(!session)return;const record=await createFieldRecord(client,await readJson(request),{actorStaffAccountId:session.staffAccountId});sendJson(response,record.reused?200:201,record);}
async function handleFieldMeasurementCreate(request,response,client,fieldRecordId){const session=await requireStaff(request,response,client);if(!session)return;sendJson(response,201,await addFieldMeasurement(client,fieldRecordId,await readJson(request),{actorStaffAccountId:session.staffAccountId}));}
async function handleFieldMeasurementDelete(request,response,client,fieldRecordId,measurementId){const session=await requireStaff(request,response,client);if(!session)return;sendJson(response,200,await deleteFieldMeasurement(client,fieldRecordId,measurementId,await readJson(request),{actorStaffAccountId:session.staffAccountId}));}
async function handleFieldMeasurementUpdate(request,response,client,fieldRecordId,measurementId){const session=await requireStaff(request,response,client);if(!session)return;sendJson(response,200,await updateFieldMeasurement(client,fieldRecordId,measurementId,await readJson(request),{actorStaffAccountId:session.staffAccountId}));}
async function handleFieldRecordAttachment(request,response,client,fieldRecordId,attachmentStorage){const session=await requireStaff(request,response,client);if(!session)return;if(!attachmentStorage){sendJson(response,503,{error:{code:'storage_unavailable'}});return;}const exists=await client.query('SELECT id FROM field_record WHERE id=$1',[fieldRecordId]);if(!exists.rowCount){sendJson(response,404,{error:{code:'not_found'}});return;}const attachment=await createAttachment(client,{...(await readJson(request)),purpose:'field_report',entityType:'field_record',entityId:fieldRecordId},{bucket:attachmentStorage.bucket});const uploadUrl=await attachmentStorage.createUploadUrl({objectKey:attachment.objectKey,contentType:attachment.contentType});sendJson(response,201,{attachment:toPublicAttachment(attachment),uploadUrl});}
async function handleCompletionReportDraft(request,response,client,bookingId){const session=await requireStaff(request,response,client);if(!session)return;sendJson(response,201,await createCompletionReport(client,bookingId,await readJson(request),{actorStaffAccountId:session.staffAccountId}));}
async function handleCompletionReportUpdate(request,response,client,bookingId){const session=await requireStaff(request,response,client);if(!session)return;sendJson(response,200,await updateCompletionReport(client,bookingId,await readJson(request),{actorStaffAccountId:session.staffAccountId}));}
async function handleCompletionReportSubmit(request,response,client,bookingId){const session=await requireStaff(request,response,client);if(!session)return;sendJson(response,200,await submitCompletionReport(client,bookingId,await readJson(request),{actorStaffAccountId:session.staffAccountId}));}
async function handleCompletionFollowUpResolve(request,response,client,bookingId){const session=await requireAdmin(request,response,client);if(!session)return;sendJson(response,200,await resolveCompletionFollowUp(client,bookingId,await readJson(request),{actorStaffAccountId:session.staffAccountId}));}
async function handleCompletionReportDetail(request,response,client,bookingId){const session=await requireStaff(request,response,client);if(!session)return;const report=await getCompletionReport(client,bookingId);if(!report){sendJson(response,404,{error:{code:'not_found'}});return;}sendJson(response,200,report);}
async function handleCompletionReportAttachment(request,response,client,bookingId,attachmentStorage){const session=await requireStaff(request,response,client);if(!session)return;if(!attachmentStorage){sendJson(response,503,{error:{code:'storage_unavailable'}});return;}const report=await client.query("SELECT id FROM completion_report WHERE booking_id=$1 AND status='draft'",[bookingId]);if(!report.rowCount){sendJson(response,404,{error:{code:'not_found'}});return;}const attachment=await createAttachment(client,{...(await readJson(request)),purpose:'field_report',entityType:'completion_report',entityId:report.rows[0].id},{bucket:attachmentStorage.bucket});const uploadUrl=await attachmentStorage.createUploadUrl({objectKey:attachment.objectKey,contentType:attachment.contentType});sendJson(response,201,{attachment:toPublicAttachment(attachment),uploadUrl});}
async function handleAttachmentUploadComplete(request,response,client,attachmentId,attachmentStorage){const session=await requireStaff(request,response,client);if(!session)return;if(!attachmentStorage?.verifyUpload||!attachmentStorage.downloadObject||!attachmentStorage.putObject||!attachmentStorage.processImage){sendJson(response,503,{error:{code:'storage_unavailable'}});return;}await confirmAttachmentUpload(client,attachmentId,{verifyUpload:attachmentStorage.verifyUpload,downloadObject:attachmentStorage.downloadObject,putObject:attachmentStorage.putObject,processImage:attachmentStorage.processImage});response.writeHead(204);response.end();}
async function handleAttachmentDelete(request,response,client,attachmentId,attachmentStorage){const session=await requireStaff(request,response,client);if(!session)return;if(!attachmentStorage?.deleteObject){sendJson(response,503,{error:{code:'storage_unavailable'}});return;}const attachment=await deleteDraftAttachment(client,attachmentId);await Promise.all([attachment.objectKey,attachment.thumbnailObjectKey].filter(Boolean).map((objectKey)=>attachmentStorage.deleteObject({objectKey})));response.writeHead(204);response.end();}
async function handlePrivateAttachmentDownload(request,response,client,attachmentId,attachmentStorage){const session=await requireStaff(request,response,client);if(!session)return;if(!attachmentStorage?.createDownloadUrl){sendJson(response,503,{error:{code:'storage_unavailable'}});return;}const attachment=await getPrivateStaffAttachment(client,attachmentId);if(!attachment){sendJson(response,404,{error:{code:'not_found'}});return;}sendJson(response,200,{downloadUrl:await attachmentStorage.createDownloadUrl({objectKey:attachment.objectKey,contentType:attachment.contentType}),contentType:attachment.contentType});}
async function handleAuditEvents(request,response,client,url){const session=await requireAdmin(request,response,client);if(!session)return;sendJson(response,200,await listAuditEvents(client,{action:url.searchParams.get('action')??undefined}));}
async function handleFieldWork(request,response,client,url){const session=await requireStaff(request,response,client);if(!session)return;const teamId=url.searchParams.has('teamId')?Number(url.searchParams.get('teamId')):undefined;const assigneeId=url.searchParams.has('assigneeId')?Number(url.searchParams.get('assigneeId')):undefined;sendJson(response,200,await listFieldWork(client,{date:url.searchParams.get('date'),teamId,assigneeId}));}
async function handleFieldRecordDetail(request,response,client,fieldRecordId){const session=await requireStaff(request,response,client);if(!session)return;const record=await getFieldRecordDetail(client,fieldRecordId);if(!record){sendJson(response,404,{error:{code:'not_found'}});return;}sendJson(response,200,record);}
async function handleFieldRecordUpdate(request,response,client,fieldRecordId){const session=await requireStaff(request,response,client);if(!session)return;sendJson(response,200,await updateFieldRecord(client,fieldRecordId,await readJson(request),{actorStaffAccountId:session.staffAccountId}));}
async function handleFieldRecordSubmit(request,response,client,fieldRecordId){const session=await requireStaff(request,response,client);if(!session)return;sendJson(response,200,await submitFieldRecord(client,fieldRecordId,await readJson(request),{actorStaffAccountId:session.staffAccountId}));}

async function handleAssignment(request, response, client, intakeId) {
  const session = await requireStaff(request, response, client); if (!session) return;
  await assignIntake(client, intakeId, await readJson(request), { actorStaffAccountId: session.staffAccountId });
  response.writeHead(204); response.end();
}

async function handleNote(request, response, client, intakeId) {
  const session = await requireStaff(request, response, client); if (!session) return;
  await addConsultationNote(client, intakeId, await readJson(request), { actorStaffAccountId: session.staffAccountId });
  sendJson(response, 201, {});
}

async function handleIntakeDetail(request, response, client, intakeId) {
  const session = await requireStaff(request, response, client); if (!session) return;
  const detail = await getAdminIntake(client, intakeId, { includeFullContact: session.role === 'admin' });
  if (!detail) { sendJson(response, 404, { error: { code: "not_found" } }); return; }
  sendJson(response, 200, detail);
}

async function handleEstimateCreate(request, response, client, intakeId) {
  const session = await requireStaff(request, response, client); if (!session) return;
  const estimate = await createEstimateVersion(client, intakeId, await readJson(request), { actorStaffAccountId: session.staffAccountId });
  sendJson(response, 201, estimate);
}

async function handleBookingCreate(request, response, client, estimateId) {
  const session = await requireStaff(request, response, client); if (!session) return;
  const booking = await createBookingFromEstimate(client, estimateId, await readJson(request), { actorStaffAccountId: session.staffAccountId });
  sendJson(response, 201, booking);
}

async function handleEstimateHistory(request, response, client, intakeId) {
  const session = await requireStaff(request, response, client); if (!session) return;
  sendJson(response, 200, await listEstimateVersions(client, intakeId));
}

async function handleEstimateAccessTokenIssue(request, response, client, estimateId) {
  const session = await requireStaff(request, response, client); if (!session) return;
  const token = await issueEstimateAccessToken(client, estimateId, { actorStaffAccountId: session.staffAccountId });
  sendJson(response, 201, { token });
}

async function handleEstimateAccessTokenRevoke(request, response, client, token) {
  const session = await requireStaff(request, response, client); if (!session) return;
  await revokeEstimateAccessToken(client, token, { actorStaffAccountId: session.staffAccountId });
  response.writeHead(204); response.end();
}

async function handlePublicEstimateLink(response, client, token) {
  const estimate = await resolveEstimateAccessToken(client, token);
  if (!estimate) { sendJson(response, 404, { error: { code: "not_found" } }); return; }
  sendJson(response, 200, estimate, { "cache-control": "no-store" });
}

async function handleIntakeAttachment(request, response, client, intakeId, attachmentStorage) {
  const session = await requireStaff(request, response, client); if (!session) return;
  if (!attachmentStorage) { sendJson(response, 503, { error: { code: "storage_unavailable" } }); return; }
  const exists = await client.query("SELECT id FROM intake WHERE id = $1 AND is_demo = false", [intakeId]);
  if (exists.rowCount === 0) { sendJson(response, 404, { error: { code: "not_found" } }); return; }
  const body = await readJson(request);
  const attachment = await createAttachment(client, { ...body, entityType: "intake", entityId: intakeId }, { bucket: attachmentStorage.bucket });
  const uploadUrl = await attachmentStorage.createUploadUrl({ objectKey: attachment.objectKey, contentType: attachment.contentType });
  sendJson(response, 201, { attachment: toPublicAttachment(attachment), uploadUrl });
}

async function handlePublicReview(request, response, client, token) {
  const review = await submitReview(client, token, await readJson(request));
  sendJson(response, 201, review);
}

async function handlePublicReviewConsentWithdrawal(response, client, token) {
  await withdrawReviewPublicationConsent(client, token);
  response.writeHead(204); response.end();
}

async function handlePublicReviewAttachment(request, response, client, token, attachmentStorage) {
  if (!attachmentStorage) { sendJson(response, 503, { error: { code: "storage_unavailable" } }); return; }
  const attachment = await createReviewAttachmentUpload(client, token, await readJson(request), { bucket: attachmentStorage.bucket });
  const uploadUrl = await attachmentStorage.createUploadUrl({ objectKey: attachment.objectKey, contentType: attachment.contentType });
  sendJson(response, 201, { attachment: toPublicAttachment(attachment), uploadUrl });
}

async function handlePublicReviewAttachmentUploadComplete(response, client, token, attachmentId, attachmentStorage) {
  if (!attachmentStorage?.verifyUpload || !attachmentStorage.downloadObject || !attachmentStorage.putObject || !attachmentStorage.processImage) { sendJson(response, 503, { error: { code: "storage_unavailable" } }); return; }
  if (!await canConfirmReviewAttachmentUpload(client, token, attachmentId)) { sendJson(response, 404, { error: { code: "not_found" } }); return; }
  await confirmAttachmentUpload(client, attachmentId, { verifyUpload: attachmentStorage.verifyUpload, downloadObject: attachmentStorage.downloadObject, putObject: attachmentStorage.putObject, processImage: attachmentStorage.processImage });
  response.writeHead(204); response.end();
}

async function handlePublicReviewAttachmentDownload(response, client, reviewId, attachmentId, attachmentStorage) {
  const attachment = await getPublicReviewAttachment(client, reviewId, attachmentId);
  if (!attachment) { sendJson(response, 404, { error: { code: "not_found" } }); return; }
  sendJson(response, 200, { downloadUrl: `/api/v1/public/reviews/${reviewId}/attachments/${attachmentId}/content`, contentType: attachment.contentType }, { "cache-control": "no-store" });
}

async function handlePublicReviewAttachmentContent(response, client, reviewId, attachmentId, attachmentStorage) {
  if (!attachmentStorage?.downloadObject) { sendJson(response, 503, { error: { code: "storage_unavailable" } }); return; }
  const attachment = await getPublicReviewAttachment(client, reviewId, attachmentId);
  if (!attachment) { sendJson(response, 404, { error: { code: "not_found" } }); return; }
  const body = await attachmentStorage.downloadObject({ objectKey: attachment.objectKey });
  response.writeHead(200, { "content-type": attachment.contentType, "cache-control": "no-store", "x-content-type-options": "nosniff" });
  response.end(body);
}

async function handlePublicReviewList(response, client, url) {
  const rawHasPhoto = url.searchParams.get("hasPhoto");
  if (rawHasPhoto !== null && !["true", "false"].includes(rawHasPhoto)) { const error = new Error("invalid photo filter"); error.code = "validation_error"; throw error; }
  sendJson(response, 200, await listPublicReviews(client, { moveType: url.searchParams.get("moveType") ?? undefined, hasPhoto: rawHasPhoto === null ? undefined : rawHasPhoto === "true" }), { "cache-control": "no-store" });
}

async function handlePublicReviewDetail(response, client, reviewId) {
  const review = await getPublicReviewDetail(client, reviewId);
  if (!review) { sendJson(response, 404, { error: { code: "not_found" } }); return; }
  sendJson(response, 200, review, { "cache-control": "no-store" });
}

async function handleAdminReviewStatus(request, response, client, reviewId) {
  const session = await requireStaff(request, response, client); if (!session) return;
  await updateReviewStatus(client, reviewId, await readJson(request), { actorStaffAccountId: session.staffAccountId });
  response.writeHead(204); response.end();
}

async function handleAdminReviewReply(request, response, client, reviewId) {
  const session = await requireStaff(request, response, client); if (!session) return;
  await upsertAdminReviewReply(client, reviewId, await readJson(request), { actorStaffAccountId: session.staffAccountId });
  response.writeHead(204); response.end();
}

async function handleAdminReviewDetail(request, response, client, reviewId) {
  const session = await requireStaff(request, response, client); if (!session) return;
  const review = await getAdminReviewDetail(client, reviewId);
  if (!review) { sendJson(response, 404, { error: { code: "not_found" } }); return; }
  sendJson(response, 200, review);
}

async function handleFeaturedReviewsSave(request, response, client) {
  const session = await requireStaff(request, response, client); if (!session) return;
  sendJson(response, 200, await replaceFeaturedReviews(client, await readJson(request), { actorStaffAccountId: session.staffAccountId }));
}

async function handleFeaturedReviewsConfiguration(request, response, client) {
  const session = await requireStaff(request, response, client); if (!session) return;
  sendJson(response, 200, await getFeaturedReviewConfiguration(client));
}

async function handleReviewTokenIssue(request, response, client, bookingId) {
  const session = await requireStaff(request, response, client); if (!session) return;
  const token = await issueReviewToken(client, bookingId, { actorStaffAccountId: session.staffAccountId });
  sendJson(response, 201, { token });
}

async function handleReviewTokenRevoke(request, response, client, token) {
  const session = await requireStaff(request, response, client); if (!session) return;
  await revokeReviewToken(client, token);
  response.writeHead(204); response.end();
}

async function handleAdminReviewList(request, response, client, url) {
  const session = await requireStaff(request, response, client); if (!session) return;
  const numberParam = (name) => url.searchParams.has(name) ? Number(url.searchParams.get(name)) : undefined;
  sendJson(response, 200, await listAdminReviews(client, { status: url.searchParams.get("status") ?? undefined, query: url.searchParams.get("query") ?? undefined, minRating: numberParam("minRating"), maxRating: numberParam("maxRating"), from: url.searchParams.get("from") ?? undefined, to: url.searchParams.get("to") ?? undefined }));
}

export function createServer({ client, attachmentStorage, logger, kakaoOAuth, kakaoSuccessRedirectUrl, weatherClient } = {}) {
  return http.createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const suppliedRequestId = request.headers["x-request-id"];
    const requestId = typeof suppliedRequestId === "string" && /^[A-Za-z0-9_-]{8,128}$/.test(suppliedRequestId) ? suppliedRequestId : randomUUID();
    const startedAt = Date.now();
    response.setHeader("x-request-id", requestId);
    response.once("finish", () => logger?.info?.({ requestId, method: request.method, path: url.pathname, status: response.statusCode, durationMs: Date.now() - startedAt }));
    if (request.method === "GET" && url.pathname === "/health") {
      sendJson(response, 200, { status: "ok" });
      return;
    }
    if (request.method === "GET" && url.pathname === "/api/v1/auth/kakao") { handleKakaoLoginStart(response, kakaoOAuth); return; }
    if (request.method === "GET" && url.pathname === "/api/v1/auth/kakao/callback") { handleKakaoLoginCallback(request, response, client, url, kakaoOAuth, kakaoSuccessRedirectUrl); return; }
    if (request.method === "GET" && url.pathname === "/api/v1/public/auth/session") { handleCustomerOAuthSession(request, response, client).catch(() => { if (!response.headersSent) sendJson(response, 500, { error: { code: "internal_error" } }); }); return; }
    if (request.method === "DELETE" && url.pathname === "/api/v1/public/auth/session") { handleCustomerOAuthLogout(request, response, client).catch(() => { if (!response.headersSent) sendJson(response, 500, { error: { code: "internal_error" } }); }); return; }
    if (request.method === "POST" && url.pathname === "/api/v1/public/auth/customer-link") { handleCustomerOAuthLink(request, response, client).catch(() => { if (!response.headersSent) sendJson(response, 500, { error: { code: "internal_error" } }); }); return; }
    if (request.method === "GET" && url.pathname === "/api/v1/admin/weather") { handleAdminWeather(request, response, client, url, weatherClient); return; }
    if (request.method === "GET" && url.pathname === "/ready") {
      Promise.all([client.query('SELECT 1'), attachmentStorage?.checkReady?.()]).then(() => sendJson(response, 200, { status: 'ready' })).catch(() => sendJson(response, 503, { status: 'unavailable' }));
      return;
    }
    if (request.method === "POST" && url.pathname === "/api/v1/admin/sessions") {
      handleLogin(request, response, client).catch(() => {
        if (!response.headersSent) sendJson(response, 500, { error: { code: "internal_error" } });
      });
      return;
    }
    if (request.method === "DELETE" && url.pathname === "/api/v1/admin/sessions") {
      handleLogout(request, response, client).catch(() => {
        if (!response.headersSent) sendJson(response, 500, { error: { code: "internal_error" } });
      });
      return;
    }
    const deactivateMatch = url.pathname.match(/^\/api\/v1\/admin\/staff\/(\d+)\/deactivate$/);
    if (request.method === "PATCH" && deactivateMatch) {
      handleStaffDeactivate(request, response, client, Number(deactivateMatch[1])).catch(() => {
        if (!response.headersSent) sendJson(response, 500, { error: { code: "internal_error" } });
      });
      return;
    }
    const roleMatch = url.pathname.match(/^\/api\/v1\/admin\/staff\/(\d+)\/role$/);
    if (request.method === "PATCH" && roleMatch) {
      handleStaffRoleChange(request, response, client, Number(roleMatch[1])).catch(() => {
        if (!response.headersSent) sendJson(response, 500, { error: { code: "internal_error" } });
      });
      return;
    }
    if (request.method === "POST" && url.pathname === "/api/v1/public/intakes") {
      handlePublicIntake(request, response, client).catch((error) => {
        if (response.headersSent) return;
        if (error.code === "validation_error") {
          sendJson(response, 422, { error: { code: error.code, fields: error.fields } });
          return;
        }
        if (error.code === "idempotency_conflict") {
          sendJson(response, 409, { error: { code: error.code } });
          return;
        }
        sendJson(response, 500, { error: { code: "internal_error" } });
      });
      return;
    }
    if (request.method === "GET" && url.pathname === "/api/v1/admin/staff") {
      handleStaffList(request, response, client).catch(() => {
        if (!response.headersSent) sendJson(response, 500, { error: { code: "internal_error" } });
      });
      return;
    }
    if(request.method==='GET'&&url.pathname==='/api/v1/admin/audit-events'){handleAuditEvents(request,response,client,url).catch(()=>{if(!response.headersSent)sendJson(response,500,{error:{code:'internal_error'}});});return;}
    if(request.method==='GET'&&url.pathname==='/api/v1/admin/field-work'){handleFieldWork(request,response,client,url).catch((error)=>{if(!response.headersSent&&error.code==='validation_error')sendJson(response,422,{error:{code:error.code}});else if(!response.headersSent)sendJson(response,500,{error:{code:'internal_error'}});});return;}
    if(request.method==='GET'&&url.pathname==='/api/v1/admin/schedule'){handleCalendar(request,response,client,url).catch((error)=>{if(!response.headersSent&&error.code==='validation_error')sendJson(response,422,{error:{code:error.code}});else if(!response.headersSent)sendJson(response,500,{error:{code:'internal_error'}});});return;}
    if (request.method === "POST" && url.pathname === "/api/v1/admin/teams") { handleTeamCreate(request, response, client).catch((error) => { if (!response.headersSent && error.code === 'validation_error') sendJson(response, 422, { error: { code: error.code } }); else if (!response.headersSent) sendJson(response, 500, { error: { code: 'internal_error' } }); }); return; }
    const teamDetailMatch=url.pathname.match(/^\/api\/v1\/admin\/teams\/(\d+)$/);if(request.method==='GET'&&teamDetailMatch){handleTeamDetail(request,response,client,Number(teamDetailMatch[1])).catch((error)=>{if(!response.headersSent&&error.code==='validation_error')sendJson(response,422,{error:{code:error.code}});else if(!response.headersSent)sendJson(response,500,{error:{code:'internal_error'}});});return;}
    const teamMemberMatch=url.pathname.match(/^\/api\/v1\/admin\/teams\/(\d+)\/members$/);if(request.method==='POST'&&teamMemberMatch){handleTeamMemberAdd(request,response,client,Number(teamMemberMatch[1])).catch((error)=>{if(!response.headersSent&&['not_found','staff_not_found'].includes(error.code))sendJson(response,404,{error:{code:error.code}});else if(!response.headersSent&&error.code==='validation_error')sendJson(response,422,{error:{code:error.code}});else if(!response.headersSent)sendJson(response,500,{error:{code:'internal_error'}});});return;}
    const teamMemberDeleteMatch=url.pathname.match(/^\/api\/v1\/admin\/teams\/(\d+)\/members\/(\d+)$/);if(request.method==='DELETE'&&teamMemberDeleteMatch){handleTeamMemberRemove(request,response,client,Number(teamMemberDeleteMatch[1]),Number(teamMemberDeleteMatch[2])).catch((error)=>{if(!response.headersSent&&error.code==='not_found')sendJson(response,404,{error:{code:error.code}});else if(!response.headersSent&&error.code==='validation_error')sendJson(response,422,{error:{code:error.code}});else if(!response.headersSent)sendJson(response,500,{error:{code:'internal_error'}});});return;}
    if (request.method === "POST" && url.pathname === "/api/v1/admin/vehicles") { handleVehicleCreate(request, response, client).catch((error) => { if (!response.headersSent && error.code === 'validation_error') sendJson(response, 422, { error: { code: error.code } }); else if (!response.headersSent) sendJson(response, 500, { error: { code: 'internal_error' } }); }); return; }
    const teamUnavailabilityMatch = url.pathname.match(/^\/api\/v1\/admin\/teams\/(\d+)\/unavailability$/);
    if (request.method === "POST" && teamUnavailabilityMatch) { handleTeamUnavailability(request, response, client, Number(teamUnavailabilityMatch[1])).catch((error) => { if (!response.headersSent && error.code === 'not_found') sendJson(response, 404, { error: { code: error.code } }); else if (!response.headersSent && error.code === 'validation_error') sendJson(response, 422, { error: { code: error.code } }); else if (!response.headersSent) sendJson(response, 500, { error: { code: 'internal_error' } }); }); return; }
    const vehicleUnavailabilityMatch = url.pathname.match(/^\/api\/v1\/admin\/vehicles\/(\d+)\/unavailability$/);
    if (request.method === "POST" && vehicleUnavailabilityMatch) { handleVehicleUnavailability(request, response, client, Number(vehicleUnavailabilityMatch[1])).catch((error) => { if (!response.headersSent && error.code === 'not_found') sendJson(response, 404, { error: { code: error.code } }); else if (!response.headersSent && error.code === 'validation_error') sendJson(response, 422, { error: { code: error.code } }); else if (!response.headersSent) sendJson(response, 500, { error: { code: 'internal_error' } }); }); return; }
    const teamAvailabilityMatch=url.pathname.match(/^\/api\/v1\/admin\/teams\/(\d+)\/availability$/);if(request.method==='PATCH'&&teamAvailabilityMatch){handleTeamAvailability(request,response,client,Number(teamAvailabilityMatch[1])).catch((error)=>{if(!response.headersSent&&error.code==='not_found')sendJson(response,404,{error:{code:error.code}});else if(!response.headersSent&&error.code==='validation_error')sendJson(response,422,{error:{code:error.code}});else if(!response.headersSent)sendJson(response,500,{error:{code:'internal_error'}});});return;}
    const vehicleAvailabilityMatch=url.pathname.match(/^\/api\/v1\/admin\/vehicles\/(\d+)\/availability$/);if(request.method==='PATCH'&&vehicleAvailabilityMatch){handleVehicleAvailability(request,response,client,Number(vehicleAvailabilityMatch[1])).catch((error)=>{if(!response.headersSent&&error.code==='not_found')sendJson(response,404,{error:{code:error.code}});else if(!response.headersSent&&error.code==='validation_error')sendJson(response,422,{error:{code:error.code}});else if(!response.headersSent)sendJson(response,500,{error:{code:'internal_error'}});});return;}
    const bookingScheduleMatch = url.pathname.match(/^\/api\/v1\/admin\/bookings\/(\d+)\/schedule$/);
    if (request.method === "PUT" && bookingScheduleMatch) { handleBookingSchedule(request, response, client, Number(bookingScheduleMatch[1])).catch((error) => { if (!response.headersSent && error.code === 'schedule_conflict') sendJson(response, 409, { error: { code: error.code } }); else if (!response.headersSent && ['validation_error','not_schedulable','resource_unavailable'].includes(error.code)) sendJson(response, 422, { error: { code: error.code } }); else if (!response.headersSent) sendJson(response, 500, { error: { code: 'internal_error' } }); }); return; }
    const bookingStatusMatch = url.pathname.match(/^\/api\/v1\/admin\/bookings\/(\d+)\/status$/);
    if (request.method === "PATCH" && bookingStatusMatch) { handleBookingStatus(request, response, client, Number(bookingStatusMatch[1])).catch((error) => { if (!response.headersSent && error.code === 'not_found') sendJson(response, 404, { error: { code: error.code } }); else if (!response.headersSent && ['validation_error','invalid_transition'].includes(error.code)) sendJson(response, 422, { error: { code: error.code } }); else if (!response.headersSent) sendJson(response, 500, { error: { code: 'internal_error' } }); }); return; }
    const completionReportMatch=url.pathname.match(/^\/api\/v1\/admin\/bookings\/(\d+)\/completion-report$/);if(request.method==='GET'&&completionReportMatch){handleCompletionReportDetail(request,response,client,Number(completionReportMatch[1])).catch(()=>{if(!response.headersSent)sendJson(response,500,{error:{code:'internal_error'}});});return;}if(request.method==='PATCH'&&completionReportMatch){handleCompletionReportUpdate(request,response,client,Number(completionReportMatch[1])).catch((error)=>{if(!response.headersSent&&error.code==='not_found')sendJson(response,404,{error:{code:error.code}});else if(!response.headersSent&&error.code==='version_conflict')sendJson(response,409,{error:{code:error.code}});else if(!response.headersSent&&['validation_error','not_editable'].includes(error.code))sendJson(response,422,{error:{code:error.code}});else if(!response.headersSent)sendJson(response,500,{error:{code:'internal_error'}});});return;}if(request.method==='PUT'&&completionReportMatch){handleCompletionReportDraft(request,response,client,Number(completionReportMatch[1])).catch((error)=>{if(!response.headersSent&&['validation_error','not_reportable','report_exists'].includes(error.code))sendJson(response,422,{error:{code:error.code}});else if(!response.headersSent)sendJson(response,500,{error:{code:'internal_error'}});});return;}
    const completionSubmitMatch=url.pathname.match(/^\/api\/v1\/admin\/bookings\/(\d+)\/completion-report\/submit$/);if(request.method==='POST'&&completionSubmitMatch){handleCompletionReportSubmit(request,response,client,Number(completionSubmitMatch[1])).catch((error)=>{if(!response.headersSent&&error.code==='not_found')sendJson(response,404,{error:{code:error.code}});else if(!response.headersSent&&error.code==='version_conflict')sendJson(response,409,{error:{code:error.code}});else if(!response.headersSent&&['validation_error','not_reportable','missing_photos'].includes(error.code))sendJson(response,422,{error:{code:error.code}});else if(!response.headersSent)sendJson(response,500,{error:{code:'internal_error'}});});return;}
    const completionFollowUpMatch=url.pathname.match(/^\/api\/v1\/admin\/bookings\/(\d+)\/completion-report\/follow-up$/);if(request.method==='PATCH'&&completionFollowUpMatch){handleCompletionFollowUpResolve(request,response,client,Number(completionFollowUpMatch[1])).catch((error)=>{if(!response.headersSent&&error.code==='not_found')sendJson(response,404,{error:{code:error.code}});else if(!response.headersSent&&error.code==='version_conflict')sendJson(response,409,{error:{code:error.code}});else if(!response.headersSent&&['validation_error','not_resolvable'].includes(error.code))sendJson(response,422,{error:{code:error.code}});else if(!response.headersSent)sendJson(response,500,{error:{code:'internal_error'}});});return;}
    const completionAttachmentMatch=url.pathname.match(/^\/api\/v1\/admin\/bookings\/(\d+)\/completion-report\/attachments$/);if(request.method==='POST'&&completionAttachmentMatch){handleCompletionReportAttachment(request,response,client,Number(completionAttachmentMatch[1]),attachmentStorage).catch((error)=>{if(!response.headersSent&&error.code==='validation_error')sendJson(response,422,{error:{code:error.code,fields:error.fields}});else if(!response.headersSent)sendJson(response,500,{error:{code:'internal_error'}});});return;}
    const attachmentUploadCompleteMatch=url.pathname.match(/^\/api\/v1\/admin\/attachments\/(\d+)\/complete$/);if(request.method==='POST'&&attachmentUploadCompleteMatch){handleAttachmentUploadComplete(request,response,client,Number(attachmentUploadCompleteMatch[1]),attachmentStorage).catch((error)=>{if(!response.headersSent&&error.code==='not_found')sendJson(response,404,{error:{code:error.code}});else if(!response.headersSent&&['upload_incomplete','image_processing_failed'].includes(error.code))sendJson(response,422,{error:{code:error.code}});else if(!response.headersSent)sendJson(response,500,{error:{code:'internal_error'}});});return;}
    const attachmentDownloadMatch=url.pathname.match(/^\/api\/v1\/admin\/attachments\/(\d+)\/download$/);if(request.method==='GET'&&attachmentDownloadMatch){handlePrivateAttachmentDownload(request,response,client,Number(attachmentDownloadMatch[1]),attachmentStorage).catch(()=>{if(!response.headersSent)sendJson(response,500,{error:{code:'internal_error'}});});return;}
    const attachmentDeleteMatch=url.pathname.match(/^\/api\/v1\/admin\/attachments\/(\d+)$/);if(request.method==='DELETE'&&attachmentDeleteMatch){handleAttachmentDelete(request,response,client,Number(attachmentDeleteMatch[1]),attachmentStorage).catch((error)=>{if(!response.headersSent&&error.code==='not_found')sendJson(response,404,{error:{code:error.code}});else if(!response.headersSent&&error.code==='not_editable')sendJson(response,422,{error:{code:error.code}});else if(!response.headersSent)sendJson(response,500,{error:{code:'internal_error'}});});return;}
    if (request.method === 'GET' && url.pathname === '/api/v1/admin/analytics.csv') { handleAnalyticsCsv(request, response, client, url).catch((error) => { if (!response.headersSent && error.code === 'validation_error') sendJson(response, 422, { error: { code: error.code } }); else if (!response.headersSent) sendJson(response, 500, { error: { code: 'internal_error' } }); }); return; }
    if (request.method === 'GET' && url.pathname === '/api/v1/admin/analytics') { handleAnalytics(request, response, client, url).catch((error) => { if (!response.headersSent && error.code === 'validation_error') sendJson(response, 422, { error: { code: error.code } }); else if (!response.headersSent) sendJson(response, 500, { error: { code: 'internal_error' } }); }); return; }
    if (request.method === 'GET' && url.pathname === '/api/v1/admin/dashboard') { handleDashboard(request, response, client, url).catch((error) => { if (!response.headersSent && error.code === 'validation_error') sendJson(response, 422, { error: { code: error.code } }); else if (!response.headersSent) sendJson(response, 500, { error: { code: 'internal_error' } }); }); return; }
    if (request.method === 'POST' && url.pathname === '/api/v1/admin/field-records') { handleFieldRecordCreate(request,response,client).catch((error)=>{if(!response.headersSent&&error.code==='not_found')sendJson(response,404,{error:{code:error.code}});else if(!response.headersSent&&['validation_error','record_exists'].includes(error.code))sendJson(response,422,{error:{code:error.code}});else if(!response.headersSent)sendJson(response,500,{error:{code:'internal_error'}});});return; }
    const fieldRecordDetailMatch=url.pathname.match(/^\/api\/v1\/admin\/field-records\/(\d+)$/);if(request.method==='GET'&&fieldRecordDetailMatch){handleFieldRecordDetail(request,response,client,Number(fieldRecordDetailMatch[1])).catch(()=>{if(!response.headersSent)sendJson(response,500,{error:{code:'internal_error'}});});return;}
    if(request.method==='PATCH'&&fieldRecordDetailMatch){handleFieldRecordUpdate(request,response,client,Number(fieldRecordDetailMatch[1])).catch((error)=>{if(!response.headersSent&&error.code==='not_found')sendJson(response,404,{error:{code:error.code}});else if(!response.headersSent&&error.code==='version_conflict')sendJson(response,409,{error:{code:error.code}});else if(!response.headersSent&&['validation_error','not_editable'].includes(error.code))sendJson(response,422,{error:{code:error.code}});else if(!response.headersSent)sendJson(response,500,{error:{code:'internal_error'}});});return;}
    const fieldRecordSubmitMatch=url.pathname.match(/^\/api\/v1\/admin\/field-records\/(\d+)\/submit$/);if(request.method==='POST'&&fieldRecordSubmitMatch){handleFieldRecordSubmit(request,response,client,Number(fieldRecordSubmitMatch[1])).catch((error)=>{if(!response.headersSent&&error.code==='not_found')sendJson(response,404,{error:{code:error.code}});else if(!response.headersSent&&error.code==='version_conflict')sendJson(response,409,{error:{code:error.code}});else if(!response.headersSent&&error.code==='validation_error')sendJson(response,422,{error:{code:error.code}});else if(!response.headersSent)sendJson(response,500,{error:{code:'internal_error'}});});return;}
    const fieldMeasurementMatch=url.pathname.match(/^\/api\/v1\/admin\/field-records\/(\d+)\/measurements$/);
    if(request.method==='POST'&&fieldMeasurementMatch){handleFieldMeasurementCreate(request,response,client,Number(fieldMeasurementMatch[1])).catch((error)=>{if(!response.headersSent&&error.code==='not_found')sendJson(response,404,{error:{code:error.code}});else if(!response.headersSent&&error.code==='version_conflict')sendJson(response,409,{error:{code:error.code}});else if(!response.headersSent&&['validation_error','not_editable'].includes(error.code))sendJson(response,422,{error:{code:error.code}});else if(!response.headersSent)sendJson(response,500,{error:{code:'internal_error'}});});return;}
    const fieldMeasurementDetailMatch=url.pathname.match(/^\/api\/v1\/admin\/field-records\/(\d+)\/measurements\/(\d+)$/);if(request.method==='DELETE'&&fieldMeasurementDetailMatch){handleFieldMeasurementDelete(request,response,client,Number(fieldMeasurementDetailMatch[1]),Number(fieldMeasurementDetailMatch[2])).catch((error)=>{if(!response.headersSent&&error.code==='not_found')sendJson(response,404,{error:{code:error.code}});else if(!response.headersSent&&error.code==='version_conflict')sendJson(response,409,{error:{code:error.code}});else if(!response.headersSent&&['validation_error','not_editable'].includes(error.code))sendJson(response,422,{error:{code:error.code}});else if(!response.headersSent)sendJson(response,500,{error:{code:'internal_error'}});});return;}if(request.method==='PATCH'&&fieldMeasurementDetailMatch){handleFieldMeasurementUpdate(request,response,client,Number(fieldMeasurementDetailMatch[1]),Number(fieldMeasurementDetailMatch[2])).catch((error)=>{if(!response.headersSent&&error.code==='not_found')sendJson(response,404,{error:{code:error.code}});else if(!response.headersSent&&error.code==='version_conflict')sendJson(response,409,{error:{code:error.code}});else if(!response.headersSent&&['validation_error','not_editable'].includes(error.code))sendJson(response,422,{error:{code:error.code}});else if(!response.headersSent)sendJson(response,500,{error:{code:'internal_error'}});});return;}
    const fieldAttachmentMatch=url.pathname.match(/^\/api\/v1\/admin\/field-records\/(\d+)\/attachments$/);
    if(request.method==='POST'&&fieldAttachmentMatch){handleFieldRecordAttachment(request,response,client,Number(fieldAttachmentMatch[1]),attachmentStorage).catch((error)=>{if(!response.headersSent&&error.code==='validation_error')sendJson(response,422,{error:{code:error.code,fields:error.fields}});else if(!response.headersSent)sendJson(response,500,{error:{code:'internal_error'}});});return;}
    if (request.method === "GET" && url.pathname === "/api/v1/admin/intakes") {
      handleAdminIntakeList(request, response, client, url).catch(() => {
        if (!response.headersSent) sendJson(response, 500, { error: { code: "internal_error" } });
      });
      return;
    }
    if (request.method === "POST" && url.pathname === "/api/v1/admin/intakes") {
      handleManualIntake(request, response, client).catch((error) => {
        if (!response.headersSent && error.code === "validation_error") {
          sendJson(response, 422, { error: { code: error.code, fields: error.fields } });
          return;
        }
        if (!response.headersSent) sendJson(response, 500, { error: { code: "internal_error" } });
      });
      return;
    }
    const intakeStatusMatch = url.pathname.match(/^\/api\/v1\/admin\/intakes\/(\d+)\/status$/);
    if (request.method === "PATCH" && intakeStatusMatch) {
      handleIntakeStatusChange(request, response, client, Number(intakeStatusMatch[1])).catch((error) => {
        if (!response.headersSent && error.code === "validation_error") {
          sendJson(response, 422, { error: { code: error.code, fields: error.fields } });
          return;
        }
        if (!response.headersSent && error.code === "version_conflict") {
          sendJson(response, 409, { error: { code: error.code } });
          return;
        }
        if (!response.headersSent) sendJson(response, 500, { error: { code: "internal_error" } });
      });
      return;
    }
    const assignmentMatch = url.pathname.match(/^\/api\/v1\/admin\/intakes\/(\d+)\/assignment$/);
    if (request.method === "PATCH" && assignmentMatch) { handleAssignment(request, response, client, Number(assignmentMatch[1])).catch(() => { if (!response.headersSent) sendJson(response, 500, { error: { code: "internal_error" } }); }); return; }
    const noteMatch = url.pathname.match(/^\/api\/v1\/admin\/intakes\/(\d+)\/notes$/);
    if (request.method === "POST" && noteMatch) { handleNote(request, response, client, Number(noteMatch[1])).catch(() => { if (!response.headersSent) sendJson(response, 500, { error: { code: "internal_error" } }); }); return; }
    const detailMatch = url.pathname.match(/^\/api\/v1\/admin\/intakes\/(\d+)$/);
    if (request.method === "GET" && detailMatch) { handleIntakeDetail(request, response, client, Number(detailMatch[1])).catch(() => { if (!response.headersSent) sendJson(response, 500, { error: { code: "internal_error" } }); }); return; }
    const estimateMatch = url.pathname.match(/^\/api\/v1\/admin\/intakes\/(\d+)\/estimates$/);
    if (request.method === "GET" && estimateMatch) { handleEstimateHistory(request, response, client, Number(estimateMatch[1])).catch(() => { if (!response.headersSent) sendJson(response, 500, { error: { code: "internal_error" } }); }); return; }
    if (request.method === "POST" && estimateMatch) { handleEstimateCreate(request, response, client, Number(estimateMatch[1])).catch((error) => { if (!response.headersSent && error.code === "validation_error") sendJson(response, 422, { error: { code: error.code } }); else if (!response.headersSent) sendJson(response, 500, { error: { code: "internal_error" } }); }); return; }
    const bookingMatch = url.pathname.match(/^\/api\/v1\/admin\/estimates\/(\d+)\/booking$/);
    if (request.method === "POST" && bookingMatch) { handleBookingCreate(request, response, client, Number(bookingMatch[1])).catch((error) => { if (!response.headersSent && ["validation_error", "not_bookable"].includes(error.code)) sendJson(response, 422, { error: { code: error.code } }); else if (!response.headersSent && error.code === "booking_exists") sendJson(response, 409, { error: { code: error.code } }); else if (!response.headersSent) sendJson(response, 500, { error: { code: "internal_error" } }); }); return; }
    const estimateAccessTokenIssueMatch = url.pathname.match(/^\/api\/v1\/admin\/estimates\/(\d+)\/access-tokens$/);
    if (request.method === "POST" && estimateAccessTokenIssueMatch) { handleEstimateAccessTokenIssue(request, response, client, Number(estimateAccessTokenIssueMatch[1])).catch((error) => { if (!response.headersSent && error.code === "not_eligible") sendJson(response, 422, { error: { code: error.code } }); else if (!response.headersSent) sendJson(response, 500, { error: { code: "internal_error" } }); }); return; }
    const estimateAccessTokenRevokeMatch = url.pathname.match(/^\/api\/v1\/admin\/estimate-access-tokens\/([^/]+)$/);
    if (request.method === "DELETE" && estimateAccessTokenRevokeMatch) { handleEstimateAccessTokenRevoke(request, response, client, estimateAccessTokenRevokeMatch[1]).catch(() => { if (!response.headersSent) sendJson(response, 500, { error: { code: "internal_error" } }); }); return; }
    const publicEstimateLinkMatch = url.pathname.match(/^\/api\/v1\/public\/estimate-links\/([^/]+)$/);
    if (request.method === "GET" && publicEstimateLinkMatch) { handlePublicEstimateLink(response, client, publicEstimateLinkMatch[1]).catch(() => { if (!response.headersSent) sendJson(response, 500, { error: { code: "internal_error" } }); }); return; }
    const attachmentMatch = url.pathname.match(/^\/api\/v1\/admin\/intakes\/(\d+)\/attachments$/);
    if (request.method === "POST" && attachmentMatch) { handleIntakeAttachment(request, response, client, Number(attachmentMatch[1]), attachmentStorage).catch((error) => { if (!response.headersSent && error.code === "validation_error") sendJson(response, 422, { error: { code: error.code, fields: error.fields } }); else if (!response.headersSent) sendJson(response, 500, { error: { code: "internal_error" } }); }); return; }
    if (request.method === "GET" && url.pathname === "/api/v1/admin/reviews") { handleAdminReviewList(request, response, client, url).catch((error) => { if (!response.headersSent && error.code === "validation_error") sendJson(response, 422, { error: { code: error.code } }); else if (!response.headersSent) sendJson(response, 500, { error: { code: "internal_error" } }); }); return; }
    if (request.method === "GET" && url.pathname === "/api/v1/admin/reviews/featured") { handleFeaturedReviewsConfiguration(request, response, client).catch(() => { if (!response.headersSent) sendJson(response, 500, { error: { code: "internal_error" } }); }); return; }
    if (request.method === "PUT" && url.pathname === "/api/v1/admin/reviews/featured") { handleFeaturedReviewsSave(request, response, client).catch((error) => { if (!response.headersSent && error.code === "forbidden") sendJson(response, 403, { error: { code: error.code } }); else if (!response.headersSent && error.code === "version_conflict") sendJson(response, 409, { error: { code: error.code } }); else if (!response.headersSent && ["validation_error", "not_eligible"].includes(error.code)) sendJson(response, 422, { error: { code: error.code } }); else if (!response.headersSent) sendJson(response, 500, { error: { code: "internal_error" } }); }); return; }
    const adminReviewMatch = url.pathname.match(/^\/api\/v1\/admin\/reviews\/(\d+)\/status$/);
    if (request.method === "PATCH" && adminReviewMatch) { handleAdminReviewStatus(request, response, client, Number(adminReviewMatch[1])).catch((error) => { if (!response.headersSent && error.code === "forbidden") sendJson(response, 403, { error: { code: error.code } }); else if (!response.headersSent && error.code === "not_found") sendJson(response, 404, { error: { code: error.code } }); else if (!response.headersSent && ["validation_error", "consent_required"].includes(error.code)) sendJson(response, 422, { error: { code: error.code } }); else if (!response.headersSent) sendJson(response, 500, { error: { code: "internal_error" } }); }); return; }
    const adminReviewReplyMatch = url.pathname.match(/^\/api\/v1\/admin\/reviews\/(\d+)\/reply$/);
    if (request.method === "PUT" && adminReviewReplyMatch) { handleAdminReviewReply(request, response, client, Number(adminReviewReplyMatch[1])).catch((error) => { if (!response.headersSent && error.code === "forbidden") sendJson(response, 403, { error: { code: error.code } }); else if (!response.headersSent && error.code === "not_found") sendJson(response, 404, { error: { code: error.code } }); else if (!response.headersSent && error.code === "validation_error") sendJson(response, 422, { error: { code: error.code } }); else if (!response.headersSent) sendJson(response, 500, { error: { code: "internal_error" } }); }); return; }
    const adminReviewDetailMatch = url.pathname.match(/^\/api\/v1\/admin\/reviews\/(\d+)$/);
    if (request.method === "GET" && adminReviewDetailMatch) { handleAdminReviewDetail(request, response, client, Number(adminReviewDetailMatch[1])).catch(() => { if (!response.headersSent) sendJson(response, 500, { error: { code: "internal_error" } }); }); return; }
    const reviewTokenIssueMatch = url.pathname.match(/^\/api\/v1\/admin\/bookings\/(\d+)\/review-token$/);
    if (request.method === "POST" && reviewTokenIssueMatch) { handleReviewTokenIssue(request, response, client, Number(reviewTokenIssueMatch[1])).catch((error) => { if (!response.headersSent && error.code === "not_eligible") sendJson(response, 422, { error: { code: error.code } }); else if (!response.headersSent) sendJson(response, 500, { error: { code: "internal_error" } }); }); return; }
    const reviewTokenRevokeMatch = url.pathname.match(/^\/api\/v1\/admin\/review-tokens\/([^/]+)$/);
    if (request.method === "DELETE" && reviewTokenRevokeMatch) { handleReviewTokenRevoke(request, response, client, reviewTokenRevokeMatch[1]).catch(() => { if (!response.headersSent) sendJson(response, 500, { error: { code: "internal_error" } }); }); return; }
    const reviewAttachmentCompleteMatch = url.pathname.match(/^\/api\/v1\/public\/review-tokens\/([^/]+)\/attachments\/(\d+)\/complete$/);
    if (request.method === "POST" && reviewAttachmentCompleteMatch) { handlePublicReviewAttachmentUploadComplete(response, client, reviewAttachmentCompleteMatch[1], Number(reviewAttachmentCompleteMatch[2]), attachmentStorage).catch((error) => { if (!response.headersSent && ["not_found", "upload_incomplete", "image_processing_failed"].includes(error.code)) sendJson(response, 422, { error: { code: error.code } }); else if (!response.headersSent) sendJson(response, 500, { error: { code: "internal_error" } }); }); return; }
    const reviewAttachmentMatch = url.pathname.match(/^\/api\/v1\/public\/review-tokens\/([^/]+)\/attachments$/);
    if (request.method === "POST" && reviewAttachmentMatch) { handlePublicReviewAttachment(request, response, client, reviewAttachmentMatch[1], attachmentStorage).catch((error) => { if (!response.headersSent && error.code === "validation_error") sendJson(response, 422, { error: { code: error.code, fields: error.fields } }); else if (!response.headersSent && error.code === "invalid_token") sendJson(response, 404, { error: { code: error.code } }); else if (!response.headersSent) sendJson(response, 500, { error: { code: "internal_error" } }); }); return; }
    const reviewConsentWithdrawalMatch = url.pathname.match(/^\/api\/v1\/public\/review-tokens\/([^/]+)\/publication-consent$/);
    if (request.method === "DELETE" && reviewConsentWithdrawalMatch) { handlePublicReviewConsentWithdrawal(response, client, reviewConsentWithdrawalMatch[1]).catch((error) => { if (!response.headersSent && ["invalid_token", "not_found"].includes(error.code)) sendJson(response, 404, { error: { code: error.code } }); else if (!response.headersSent) sendJson(response, 500, { error: { code: "internal_error" } }); }); return; }
    const reviewMatch = url.pathname.match(/^\/api\/v1\/public\/review-tokens\/([^/]+)$/);
    if (request.method === "POST" && reviewMatch) { handlePublicReview(request, response, client, reviewMatch[1]).catch((error) => { if (!response.headersSent && error.code === "validation_error") sendJson(response, 422, { error: { code: error.code } }); else if (!response.headersSent && ["invalid_token", "review_exists"].includes(error.code)) sendJson(response, 404, { error: { code: error.code } }); else if (!response.headersSent) sendJson(response, 500, { error: { code: "internal_error" } }); }); return; }
    const publicReviewAttachmentContentMatch = url.pathname.match(/^\/api\/v1\/public\/reviews\/(\d+)\/attachments\/(\d+)\/content$/);
    if (request.method === "GET" && publicReviewAttachmentContentMatch) { handlePublicReviewAttachmentContent(response, client, Number(publicReviewAttachmentContentMatch[1]), Number(publicReviewAttachmentContentMatch[2]), attachmentStorage).catch(() => { if (!response.headersSent) sendJson(response, 500, { error: { code: "internal_error" } }); }); return; }
    const publicReviewAttachmentMatch = url.pathname.match(/^\/api\/v1\/public\/reviews\/(\d+)\/attachments\/(\d+)$/);
    if (request.method === "GET" && publicReviewAttachmentMatch) { handlePublicReviewAttachmentDownload(response, client, Number(publicReviewAttachmentMatch[1]), Number(publicReviewAttachmentMatch[2]), attachmentStorage).catch(() => { if (!response.headersSent) sendJson(response, 500, { error: { code: "internal_error" } }); }); return; }
    if (request.method === "GET" && url.pathname === "/api/v1/public/reviews/featured") { getFeaturedReviews(client).then((reviews) => sendJson(response, 200, reviews, { "cache-control": "no-store" })).catch(() => { if (!response.headersSent) sendJson(response, 500, { error: { code: "internal_error" } }); }); return; }
    const publicReviewDetailMatch = url.pathname.match(/^\/api\/v1\/public\/reviews\/(\d+)$/);
    if (request.method === "GET" && publicReviewDetailMatch) { handlePublicReviewDetail(response, client, Number(publicReviewDetailMatch[1])).catch(() => { if (!response.headersSent) sendJson(response, 500, { error: { code: "internal_error" } }); }); return; }
    if (request.method === "GET" && url.pathname === "/api/v1/public/reviews") { handlePublicReviewList(response, client, url).catch((error) => { if (!response.headersSent && error.code === "validation_error") sendJson(response, 422, { error: { code: error.code } }); else if (!response.headersSent) sendJson(response, 500, { error: { code: "internal_error" } }); }); return; }
    sendJson(response, 404, { error: { code: "not_found" } });
  });
}
