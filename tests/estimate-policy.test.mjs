import assert from "node:assert/strict";
import test from "node:test";
import {
  ESTIMATE_EXCEPTION_STATES,
  PHOTO_LIMITS,
  parseMoveDate,
  validatePhotoSelection,
} from "../src/estimate-policy.mjs";

const file = (name, type, size) => ({ name, type, size });

test("photo policy is optional and accepts only documented formats within every limit", () => {
  assert.equal(PHOTO_LIMITS.required, false);
  assert.deepEqual(PHOTO_LIMITS.extensions, ["jpg", "jpeg", "png", "webp", "heic", "heif"]);

  const accepted = validatePhotoSelection([], [
    file("room.jpg", "image/jpeg", 1024),
    file("room.heic", "", 2048),
  ]);
  assert.equal(accepted.accepted.length, 2);
  assert.deepEqual(accepted.errors, []);

  const unsupported = validatePhotoSelection([], [file("room.svg", "image/svg+xml", 100)]);
  assert.equal(unsupported.accepted.length, 0);
  assert.match(unsupported.errors[0], /JPG.*PNG.*WebP.*HEIC/i);

  const perFile = validatePhotoSelection([], [file("large.jpg", "image/jpeg", PHOTO_LIMITS.perFileBytes + 1)]);
  assert.match(perFile.errors[0], /10MB/);

  const atCountLimit = Array.from({ length: PHOTO_LIMITS.maxCount }, (_, i) => file(`${i}.jpg`, "image/jpeg", 1));
  assert.match(validatePhotoSelection(atCountLimit, [file("extra.jpg", "image/jpeg", 1)]).errors[0], /10장/);

  const nearTotal = [file("existing.jpg", "image/jpeg", PHOTO_LIMITS.totalBytes - 100)];
  assert.match(validatePhotoSelection(nearTotal, [file("extra.jpg", "image/jpeg", 101)]).errors[0], /30MB/);
});

test("direct date entry normalizes keyboard-friendly formats and returns clear errors", () => {
  const bounds = { min: "2026-09-14", max: "2027-09-14" };
  assert.deepEqual(parseMoveDate("2026. 10. 03", bounds), { value: "2026-10-03", error: "" });
  assert.deepEqual(parseMoveDate("20261003", bounds), { value: "2026-10-03", error: "" });
  assert.match(parseMoveDate("tomorrow", bounds).error, /YYYY-MM-DD/);
  assert.match(parseMoveDate("2026-02-30", bounds).error, /올바른 날짜/);
  assert.match(parseMoveDate("2026-09-13", bounds).error, /과거/);
  assert.match(parseMoveDate("2027-09-15", bounds).error, /1년/);
});

test("all estimate exception states describe cause, action, and retry", () => {
  assert.deepEqual(Object.keys(ESTIMATE_EXCEPTION_STATES).sort(), [
    "date-unset",
    "missing-address",
    "network-failure",
    "unsupported-area",
  ]);
  Object.values(ESTIMATE_EXCEPTION_STATES).forEach((state) => {
    assert.ok(state.title);
    assert.ok(state.cause);
    assert.ok(state.action);
    assert.ok(state.retryLabel);
  });
});
