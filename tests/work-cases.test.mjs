import assert from "node:assert/strict";
import test from "node:test";
import { recentWorkCases } from "../src/work-cases.mjs";

test("provides complete demo content for the recent work case section", async () => {
  const { stat } = await import("node:fs/promises");
  assert.equal(recentWorkCases.length, 6);
  for (const item of recentWorkCases) {
    assert.equal(
      [
        item.id,
        item.date,
        item.area,
        item.service,
        item.title,
        item.detail,
        item.tag,
        item.verification,
        item.verificationNote,
        item.image,
        item.imageAlt,
      ].every((value) => typeof value === "string" && value.length > 0),
      true
    );
    assert.match(item.id, /^[a-z]+$/);
    assert.match(item.verification, /데모/);
    assert.match(item.image, /^\/cases\/case-[a-z]+\.webp$/);
    const fileStat = await stat(new URL(`../public${item.image}`, import.meta.url));
    assert.ok(fileStat.size > 0);
    assert.ok(fileStat.size < 80 * 1024, `${item.image} expected <80 KiB, received ${fileStat.size} bytes`);
  }
});
