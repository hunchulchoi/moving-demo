import assert from "node:assert/strict";
import test from "node:test";
import { recentWorkCases } from "../src/work-cases.mjs";

test("provides complete demo content for the recent work case section", () => {
  assert.equal(recentWorkCases.length, 3);
  for (const item of recentWorkCases) assert.equal([item.date, item.area, item.service, item.title, item.detail, item.tag].every((value) => typeof value === "string" && value.length > 0), true);
});
