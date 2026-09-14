import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { createServer } from "../server.mjs";
import { getMoveDateBounds } from "../lib/price.mjs";

const moveDateBounds = getMoveDateBounds();
const uploadToken = "test-upload-session-0001";
const uploadHeaders = (contentType = "image/jpeg", token = uploadToken) => ({
  "content-type": contentType,
  "x-upload-session": token,
});
const shiftISODate = (isoDate, days) => {
  const [year, month, day] = isoDate.split("-").map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day + days));
  return shifted.toISOString().slice(0, 10);
};

async function withServer(run) {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  try {
    await run(base, server);
  } finally {
    server.close();
    await once(server, "close");
  }
}

async function json(res) {
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

test("GET /api/addresses returns matching serviceable results", async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/api/addresses?query=${encodeURIComponent("강남")}`);
    assert.equal(res.status, 200);
    const body = await json(res);
    assert.ok(Array.isArray(body.results));
    assert.ok(body.results.length > 0);
    assert.ok(body.results.every((r) => r.label.includes("강남") || r.id.includes("gangnam")));
    assert.equal(typeof body.results[0].serviceable, "boolean");
  });
});

test("GET /api/addresses returns empty list when no match", async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/api/addresses?query=zzzz-no-match`);
    assert.equal(res.status, 200);
    const body = await json(res);
    assert.deepEqual(body.results, []);
  });
});

test("POST /api/estimates/preview returns mock price without contact", async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/api/estimates/preview`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        moveType: "studio",
        moveSize: "s",
        originId: "addr_seoul_gangnam_1",
        destinationId: "addr_seoul_mapo_1",
        moveDate: moveDateBounds.min,
      }),
    });
    assert.equal(res.status, 200);
    const body = await json(res);
    assert.equal(body.price.isMock, true);
    assert.equal(body.price.currency, "KRW");
    assert.ok(body.price.min > 0);
    assert.ok(body.price.max >= body.price.min);
    assert.match(body.price.disclaimer, /데모|모의|실제/);
    assert.ok(Array.isArray(body.factors));
    assert.equal(body.phone, undefined);
  });
});

test("POST /api/estimates/preview rejects invalid enum", async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/api/estimates/preview`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        moveType: "yacht",
        moveSize: "s",
        originId: "addr_seoul_gangnam_1",
        destinationId: "addr_seoul_mapo_1",
        moveDate: null,
      }),
    });
    assert.equal(res.status, 422);
    const body = await json(res);
    assert.equal(body.error.code, "validation_error");
    assert.ok(body.error.fields.moveType);
  });
});

test("POST /api/estimates/preview rejects the same origin and destination", async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/api/estimates/preview`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        moveType: "studio",
        moveSize: "s",
        originId: "addr_seoul_gangnam_1",
        destinationId: "addr_seoul_gangnam_1",
        moveDate: null,
      }),
    });
    assert.equal(res.status, 422);
    const body = await json(res);
    assert.equal(body.error.code, "validation_error");
    assert.match(body.error.fields.destinationId, /서로 다른 위치/);
  });
});

test("POST /api/estimates/preview accepts date boundaries and rejects dates outside them", async () => {
  await withServer(async (base) => {
    const request = (moveDate) => fetch(`${base}/api/estimates/preview`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        moveType: "studio",
        moveSize: "s",
        originId: "addr_seoul_gangnam_1",
        destinationId: "addr_seoul_mapo_1",
        moveDate,
      }),
    });

    assert.equal((await request(moveDateBounds.min)).status, 200);
    assert.equal((await request(moveDateBounds.max)).status, 200);

    const past = await request(shiftISODate(moveDateBounds.min, -1));
    assert.equal(past.status, 422);
    assert.match((await json(past)).error.fields.moveDate, /과거 날짜/);

    const tooFar = await request(shiftISODate(moveDateBounds.max, 1));
    assert.equal(tooFar.status, 422);
    assert.match((await json(tooFar)).error.fields.moveDate, /1년 후/);
  });
});

test("POST /api/estimates creates estimate without echoing phone", async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/api/estimates`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        moveType: "household",
        moveSize: "m",
        originId: "addr_seoul_gangnam_1",
        destinationId: "addr_seoul_mapo_1",
        moveDate: moveDateBounds.min,
        name: "홍길동",
        phone: "01012345678",
        consentVersion: "2026-09-08",
        idempotencyKey: "key-create-1",
      }),
    });
    assert.equal(res.status, 201);
    const body = await json(res);
    assert.match(body.estimateId, /^est_/);
    assert.equal(body.status, "received");
    assert.equal(body.price.isMock, true);
    assert.ok(Array.isArray(body.nextSteps));
    assert.equal(body.phone, undefined);
    assert.ok(!JSON.stringify(body).includes("01012345678"));
  });
});

test("POST /api/estimates is idempotent by idempotencyKey", async () => {
  await withServer(async (base) => {
    const payload = {
      moveType: "studio",
      moveSize: "xs",
      originId: "addr_seoul_gangnam_1",
      destinationId: "addr_seoul_mapo_1",
      moveDate: null,
      name: "김데모",
      phone: "01099998888",
      consentVersion: "2026-09-08",
      idempotencyKey: "key-idem-1",
    };
    const first = await fetch(`${base}/api/estimates`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    const second = await fetch(`${base}/api/estimates`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    assert.equal(first.status, 201);
    assert.equal(second.status, 201);
    const a = await json(first);
    const b = await json(second);
    assert.deepEqual(a, b);
  });
});

test("POST /api/estimates rejects unserviceable address", async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/api/estimates`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        moveType: "studio",
        moveSize: "s",
        originId: "addr_busan_haeundae_1",
        destinationId: "addr_seoul_mapo_1",
        moveDate: moveDateBounds.min,
        name: "박불가",
        phone: "01011112222",
        consentVersion: "2026-09-08",
        idempotencyKey: "key-unserviceable-1",
      }),
    });
    assert.equal(res.status, 422);
    const body = await json(res);
    assert.equal(body.error.code, "unserviceable");
  });
});

test("POST /api/estimates records consent timestamp, purpose, and excludes them from public output", async () => {
  await withServer(async (base, serverInstance) => {
    const res = await fetch(`${base}/api/estimates`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        moveType: "studio",
        moveSize: "s",
        originId: "addr_seoul_gangnam_1",
        destinationId: "addr_seoul_mapo_1",
        moveDate: moveDateBounds.min,
        name: "이지은",
        phone: "01055554444",
        consentVersion: "2026-09-08",
        idempotencyKey: "key-consent-audit-1",
      }),
    });
    assert.equal(res.status, 201);
    const body = await json(res);

    // Public response must not contain internal contact or consent details
    assert.equal(body.receivedAt, undefined);
    assert.equal(body.purpose, undefined);
    assert.equal(body._contact, undefined);

    // Internal audit record must verify consent timestamp and purpose
    assert.ok(serverInstance.store, "server must expose store for internal audit");
    const audit = serverInstance.store.getAuditRecord(body.estimateId);
    assert.ok(audit, "audit record must exist");
    assert.match(audit.receivedAt, /^\d{4}-\d{2}-\d{2}T/);
    assert.equal(audit.purpose, "이사 견적 및 상담 안내");
    assert.equal(audit.consentVersion, "2026-09-08");
    assert.equal(audit.hasPhone, true);
  });
});


test("POST /api/estimates accepts free-text address labels", async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/api/estimates`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        moveType: "household",
        moveSize: "m",
        originLabel: "서울 마포구 월드컵북로 1 101동 202호",
        destinationLabel: "경기 성남시 분당구 판교역로 235",
        moveDate: null,
        name: "김라벨",
        phone: "01012345678",
        consentVersion: "privacy-2026-09-11",
        idempotencyKey: "key-label-path-1",
      }),
    });
    assert.equal(res.status, 201);
    const body = await json(res);
    assert.match(body.estimateId, /^est_/);
    assert.equal(body.summary.originLabel, "서울 마포구 월드컵북로 1 101동 202호");
    assert.ok(body.price.isMock);

    const preview = await fetch(`${base}/api/estimates/preview`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        moveType: "household",
        moveSize: "m",
        originLabel: "서울 마포구 월드컵북로 1",
        destinationLabel: "경기 성남시 분당구 판교역로 235",
        moveDate: null,
      }),
    });
    assert.equal(preview.status, 200);
    const previewBody = await json(preview);
    assert.ok(previewBody.factors.includes("지역미상"));
  });
});

test("POST /api/estimates requires an address id or label for each side", async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/api/estimates`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        moveType: "studio",
        moveSize: "s",
        moveDate: null,
        name: "김없음",
        phone: "01012345678",
        consentVersion: "privacy-2026-09-11",
        idempotencyKey: "key-no-address-1",
      }),
    });
    assert.equal(res.status, 422);
    const body = await json(res);
    assert.equal(body.error.code, "validation_error");
    assert.ok(body.error.fields.originId);
    assert.ok(body.error.fields.destinationId);
  });
});

test("POST /api/estimates falls back to a label when the id is unknown", async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/api/estimates`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        moveType: "studio",
        moveSize: "xs",
        originId: "addr_unknown_x",
        originLabel: "서울 강남구 테헤란로 1",
        destinationId: "addr_seoul_mapo_1",
        moveDate: null,
        name: "김대체",
        phone: "01012345678",
        consentVersion: "privacy-2026-09-11",
        idempotencyKey: "key-id-fallback-1",
      }),
    });
    assert.equal(res.status, 201);
  });
});

test("POST /api/estimates replays identical submissions and rejects key reuse with a different body", async () => {
  await withServer(async (base) => {
    const payload = {
      moveType: "studio",
      moveSize: "s",
      originLabel: "서울 강남구 테헤란로 1",
      destinationLabel: "서울 마포구 월드컵북로 1",
      moveDate: null,
      name: "김멱등",
      phone: "01012345678",
      consentVersion: "privacy-2026-09-11",
      idempotencyKey: "key-idem-1",
    };
    const post = () => fetch(`${base}/api/estimates`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    const first = await json(await post());
    const second = await json(await post());
    assert.equal(first.estimateId, second.estimateId);

    const conflict = await fetch(`${base}/api/estimates`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...payload, name: "다른이름" }),
    });
    assert.equal(conflict.status, 409);
    const body = await json(conflict);
    assert.equal(body.error.code, "idempotency_conflict");
  });
});

test("POST /api/photos accepts documented formats and rejects unsupported media immediately", async () => {
  await withServer(async (base) => {
    const accepted = await fetch(`${base}/api/photos`, {
      method: "POST",
      headers: uploadHeaders("image/webp"),
      body: Buffer.from("demo-image"),
    });
    assert.equal(accepted.status, 201);

    const unsupported = await fetch(`${base}/api/photos`, {
      method: "POST",
      headers: uploadHeaders("image/svg+xml"),
      body: Buffer.from("<svg/>") ,
    });
    assert.equal(unsupported.status, 415);
    assert.equal((await json(unsupported)).error.code, "unsupported_media_type");

    const oversized = await fetch(`${base}/api/photos`, {
      method: "POST",
      headers: uploadHeaders(),
      body: Buffer.alloc(10 * 1024 * 1024 + 1, 1),
    });
    assert.equal(oversized.status, 413);
    assert.equal((await json(oversized)).error.code, "payload_too_large");
  });
});

test("POST /api/estimates/preview recognizes an unsupported exact address label", async () => {
  await withServer(async (base) => {
    const response = await fetch(`${base}/api/estimates/preview`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        moveType: "studio",
        moveSize: "s",
        originLabel: "부산 해운대구 해운대해변로 264",
        destinationLabel: "서울 마포구 월드컵북로 1",
        moveDate: null,
      }),
    });
    assert.equal(response.status, 422);
    assert.equal((await json(response)).error.code, "unserviceable");
  });
});

test("POST /api/estimates/preview rejects unknown addresses outside the supported region", async () => {
  await withServer(async (base) => {
    const response = await fetch(`${base}/api/estimates/preview`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        moveType: "studio",
        moveSize: "s",
        originLabel: "부산 수영구 광안해변로 1",
        destinationLabel: "서울 마포구 새 주소 1",
        moveDate: null,
      }),
    });
    assert.equal(response.status, 422);
    assert.equal((await json(response)).error.code, "unserviceable");
  });
});

test("photo IDs can only be deleted or linked by their upload session", async () => {
  await withServer(async (base) => {
    const uploaded = await fetch(`${base}/api/photos`, {
      method: "POST",
      headers: uploadHeaders(),
      body: Buffer.from("owned-photo"),
    });
    const { photoId } = await json(uploaded);
    const wrongToken = "different-upload-session-0002";
    const estimatePayload = {
      moveType: "studio",
      moveSize: "s",
      originId: "addr_seoul_gangnam_1",
      destinationId: "addr_seoul_mapo_1",
      moveDate: moveDateBounds.min,
      name: "사진소유권",
      phone: "01012345678",
      consentVersion: "privacy-2026-09-11",
      photoIds: [photoId],
    };

    const forbiddenDelete = await fetch(`${base}/api/photos/${photoId}`, {
      method: "DELETE",
      headers: { "x-upload-session": wrongToken },
    });
    assert.equal(forbiddenDelete.status, 404);

    const estimate = await fetch(`${base}/api/estimates`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-upload-session": wrongToken },
      body: JSON.stringify({
        ...estimatePayload,
        idempotencyKey: "photo-owner-check",
      }),
    });
    assert.equal(estimate.status, 422);
    assert.match((await json(estimate)).error.fields.photoIds, /현재 견적/);

    const ownerRequest = () => fetch(`${base}/api/estimates`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-upload-session": uploadToken },
      body: JSON.stringify({ ...estimatePayload, idempotencyKey: "photo-owner-submit" }),
    });
    const ownerEstimate = await ownerRequest();
    assert.equal(ownerEstimate.status, 201);
    const ownerBody = await json(ownerEstimate);

    const replay = await ownerRequest();
    assert.equal(replay.status, 201);
    assert.equal((await json(replay)).estimateId, ownerBody.estimateId);

    const linkedDelete = await fetch(`${base}/api/photos/${photoId}`, {
      method: "DELETE",
      headers: { "x-upload-session": uploadToken },
    });
    assert.equal(linkedDelete.status, 404);

    const relink = await fetch(`${base}/api/estimates`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-upload-session": uploadToken },
      body: JSON.stringify({ ...estimatePayload, idempotencyKey: "photo-owner-relink" }),
    });
    assert.equal(relink.status, 422);
  });
});

test("POST /api/estimates enforces photo count and total-size policy", async () => {
  await withServer(async (base) => {
    const upload = async (size) => {
      const response = await fetch(`${base}/api/photos`, {
        method: "POST",
        headers: uploadHeaders(),
        body: Buffer.alloc(size, 1),
      });
      assert.equal(response.status, 201);
      return (await json(response)).photoId;
    };
    const payload = {
      moveType: "studio",
      moveSize: "s",
      originId: "addr_seoul_gangnam_1",
      destinationId: "addr_seoul_mapo_1",
      moveDate: moveDateBounds.min,
      name: "사진정책",
      phone: "01012345678",
      consentVersion: "privacy-2026-09-11",
    };

    const tooMany = await Promise.all(Array.from({ length: 11 }, () => upload(1)));
    const countResponse = await fetch(`${base}/api/estimates`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-upload-session": uploadToken },
      body: JSON.stringify({ ...payload, photoIds: tooMany, idempotencyKey: "photo-count" }),
    });
    assert.equal(countResponse.status, 422);
    assert.match((await json(countResponse)).error.fields.photoIds, /10장/);

    const tooLargeTogether = await Promise.all(Array.from({ length: 4 }, () => upload(8 * 1024 * 1024)));
    const totalResponse = await fetch(`${base}/api/estimates`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-upload-session": uploadToken },
      body: JSON.stringify({ ...payload, photoIds: tooLargeTogether, idempotencyKey: "photo-total" }),
    });
    assert.equal(totalResponse.status, 422);
    assert.match((await json(totalResponse)).error.fields.photoIds, /30MB/);
  });
});
