import http from "node:http";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { computeMockPrice, validateEstimateInput } from "./lib/price.mjs";
import { createStore } from "./lib/store.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const addresses = JSON.parse(
  readFileSync(join(__dirname, "data", "addresses.json"), "utf8"),
);
const addressById = new Map(addresses.map((a) => [a.id, a]));

function send(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET,POST,DELETE,OPTIONS",
    "access-control-allow-headers": "content-type,x-upload-session",
  });
  res.end(payload);
}

function sendError(res, status, code, message, fields) {
  const error = { code, message };
  if (fields) error.fields = fields;
  send(res, status, { error });
}

const PHOTO_MAX_BYTES = 10 * 1024 * 1024;
const PHOTO_MAX_TOTAL_BYTES = 30 * 1024 * 1024;
const PHOTO_MAX_COUNT = 10;
const PHOTO_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"]);

function uploadSession(req) {
  const token = String(req.headers["x-upload-session"] || "");
  return /^[A-Za-z0-9_-]{16,128}$/.test(token) ? token : null;
}

function validatePhotoIds(value, store, ownerToken) {
  if (value === undefined) return { photoIds: [] };
  if (!Array.isArray(value)) return { fields: { photoIds: "사진 목록 형식이 올바르지 않습니다." } };
  const photoIds = value.filter((id) => typeof id === "string");
  if (photoIds.length !== value.length) return { fields: { photoIds: "사진 ID 형식이 올바르지 않습니다." } };
  if (photoIds.length > PHOTO_MAX_COUNT) return { fields: { photoIds: "사진은 최대 10장까지 올릴 수 있습니다." } };
  const records = photoIds.map((id) => store.getPhoto(id));
  if (records.some((record) => !record)) return { fields: { photoIds: "업로드되지 않은 사진이 포함되어 있습니다." } };
  if (photoIds.length && (!ownerToken || records.some((record) => record.ownerToken !== ownerToken || record.linkedTo))) {
    return { fields: { photoIds: "현재 견적에서 업로드한 미사용 사진만 등록할 수 있습니다." } };
  }
  const totalBytes = records.reduce((sum, record) => sum + record.size, 0);
  if (totalBytes > PHOTO_MAX_TOTAL_BYTES) return { fields: { photoIds: "사진 전체 용량은 30MB 이하로 올려주세요." } };
  return { photoIds };
}

async function readRaw(req, limit) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > limit) {
      const err = new Error("payload_too_large");
      err.code = "payload_too_large";
      throw err;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    const err = new Error("invalid_json");
    err.code = "invalid_json";
    throw err;
  }
}

function searchAddresses(query) {
  const q = (query || "").trim().toLowerCase();
  if (!q) return [];
  return addresses.filter(
    (a) =>
      a.label.toLowerCase().includes(q) ||
      a.id.toLowerCase().includes(q) ||
      a.regionCode.includes(q),
  );
}

function resolveAddress(id, label) {
  if (typeof id === "string" && id.trim()) {
    const found = addressById.get(id.trim());
    if (found) return found;
  }
  if (typeof label === "string" && label.trim()) {
    const clean = label.trim().slice(0, 200);
    const known = addresses.find((address) => address.label === clean);
    if (known && !known.serviceable) return known;
    const serviceable = /^(?:서울(?:특별시)?|경기(?:도)?|인천(?:광역시)?)\s/.test(clean);
    return { id: `label:${clean}`, label: clean, regionCode: null, serviceable };
  }
  return null;
}

function resolveAddresses(body) {
  const origin = resolveAddress(body.originId, body.originLabel);
  const destination = resolveAddress(body.destinationId, body.destinationLabel);
  const fields = {};
  if (!origin) fields.originId = "알 수 없는 출발 주소입니다.";
  if (!destination) fields.destinationId = "알 수 없는 도착 주소입니다.";
  if (Object.keys(fields).length) return { fields };
  if (!origin.serviceable || !destination.serviceable) {
    return { unserviceable: true };
  }
  return { origin, destination };
}

function publicEstimate(record) {
  return {
    estimateId: record.estimateId,
    status: record.status,
    price: record.price,
    nextSteps: record.nextSteps,
    summary: record.summary,
  };
}

export function createServer({ store = createStore() } = {}) {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://127.0.0.1");

      if (req.method === "OPTIONS") {
        send(res, 204, {});
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/addresses") {
        send(res, 200, { results: searchAddresses(url.searchParams.get("query")) });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/estimates/preview") {
        const body = await readJson(req);
        const fields = validateEstimateInput(body);
        if (fields) {
          sendError(res, 422, "validation_error", "입력값을 확인하세요.", fields);
          return;
        }
        const resolved = resolveAddresses(body);
        if (resolved.fields) {
          sendError(res, 422, "validation_error", "입력값을 확인하세요.", resolved.fields);
          return;
        }
        if (resolved.unserviceable) {
          sendError(res, 422, "unserviceable", "서비스 불가 지역입니다.");
          return;
        }
        const priced = computeMockPrice({
          moveType: body.moveType,
          moveSize: body.moveSize,
          origin: resolved.origin,
          destination: resolved.destination,
          moveDate: body.moveDate ?? null,
        });
        send(res, 200, priced);
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/photos") {
        const ownerToken = uploadSession(req);
        if (!ownerToken) {
          sendError(res, 400, "upload_session_required", "사진 업로드 세션이 필요합니다.");
          return;
        }
        const contentType = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
        const isImage = PHOTO_TYPES.has(contentType);
        if (!isImage) {
          sendError(res, 415, "unsupported_media_type", "이미지 파일만 업로드할 수 있습니다.");
          return;
        }
        let buffer;
        try {
          buffer = await readRaw(req, PHOTO_MAX_BYTES);
        } catch (err) {
          if (err?.code === "payload_too_large") {
            sendError(res, 413, "payload_too_large", "사진 한 장은 10MB 이하로 올려주세요.");
            return;
          }
          throw err;
        }
        if (!buffer.length) {
          sendError(res, 422, "validation_error", "비어 있는 파일입니다.", { photo: "빈 파일은 올릴 수 없습니다." });
          return;
        }
        const photo = store.savePhoto({ contentType, size: buffer.length, buffer, ownerToken });
        send(res, 201, { photoId: photo.photoId, size: photo.size, contentType: photo.contentType });
        return;
      }

      const photoMatch = url.pathname.match(/^\/api\/photos\/(photo_\d+)$/);
      if (req.method === "DELETE" && photoMatch) {
        if (store.deletePhoto(photoMatch[1], uploadSession(req))) {
          send(res, 204, {});
        } else {
          sendError(res, 404, "not_found", "사진을 찾을 수 없습니다.");
        }
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/estimates") {
        const body = await readJson(req);
        const fields = validateEstimateInput(body, { requireContact: true });
        if (fields) {
          sendError(res, 422, "validation_error", "입력값을 확인하세요.", fields);
          return;
        }

        const resolved = resolveAddresses(body);
        if (resolved.fields) {
          sendError(res, 422, "validation_error", "입력값을 확인하세요.", resolved.fields);
          return;
        }
        if (resolved.unserviceable) {
          sendError(res, 422, "unserviceable", "서비스 불가 지역입니다.");
          return;
        }

        const ownerToken = uploadSession(req);
        const fingerprint = JSON.stringify(body, Object.keys(body).sort());
        const existing = store.getByIdempotencyKey(body.idempotencyKey);
        if (existing) {
          if (existing.record._photoIds?.length && existing.record._uploadSession !== ownerToken) {
            sendError(res, 422, "validation_error", "사진 업로드 정책을 확인하세요.", {
              photoIds: "현재 견적에서 업로드한 사진만 등록할 수 있습니다.",
            });
            return;
          }
          if (existing.fingerprint !== fingerprint) {
            sendError(res, 409, "idempotency_conflict", "같은 키로 다른 요청이 접수되었습니다.");
            return;
          }
          send(res, 201, publicEstimate(existing.record));
          return;
        }

        const photoCheck = validatePhotoIds(body.photoIds, store, ownerToken);
        if (photoCheck.fields) {
          sendError(res, 422, "validation_error", "사진 업로드 정책을 확인하세요.", photoCheck.fields);
          return;
        }

        const priced = computeMockPrice({
          moveType: body.moveType,
          moveSize: body.moveSize,
          origin: resolved.origin,
          destination: resolved.destination,
          moveDate: body.moveDate ?? null,
        });

        const record = {
          estimateId: store.nextId(),
          status: "received",
          price: priced.price,
          nextSteps: [
            "연락 예정 시점: 데모에서는 실제 상담 연락이 발송되지 않습니다",
            "실제 운영 연락 시점은 운영 정책 확정 후 안내합니다",
            "조건 수정은 처음부터 새로 확인할 수 있습니다",
          ],
          summary: {
            moveType: body.moveType,
            moveSize: body.moveSize,
            originLabel: resolved.origin.label,
            destinationLabel: resolved.destination.label,
            moveDate: body.moveDate ?? null,
          },
          _photoIds: [],
          _uploadSession: photoCheck.photoIds.length ? ownerToken : null,
          // contact kept in memory only; never returned
          _contact: {
            name: body.name,
            phone: body.phone,
            consentVersion: body.consentVersion,
            receivedAt: new Date().toISOString(),
            purpose: "이사 견적 및 상담 안내",
          },
        };
        record._photoIds = store.linkPhotos(photoCheck.photoIds, record.estimateId, ownerToken);
        record.summary.photoCount = record._photoIds.length;
        store.save(body.idempotencyKey, record, fingerprint);
        send(res, 201, publicEstimate(record));
        return;
      }

      sendError(res, 404, "not_found", "경로를 찾을 수 없습니다.");
    } catch (err) {
      if (err?.code === "invalid_json") {
        sendError(res, 400, "invalid_json", "JSON 본문이 필요합니다.");
        return;
      }
      sendError(res, 500, "internal_error", "일시적인 오류입니다.");
    }
  });

  server.store = store;
  return server;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const port = Number(process.env.PORT || 8787);
  const server = createServer();
  server.listen(port, () => {
    console.log(`mock estimate API listening on http://127.0.0.1:${port}`);
  });
}
