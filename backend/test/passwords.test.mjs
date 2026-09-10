import assert from "node:assert/strict";
import test from "node:test";
import { hashPassword, verifyPassword } from "../src/auth/passwords.mjs";

test("verifies the password used to create an scrypt hash", async () => {
  const hash = await hashPassword("correct horse battery staple");

  assert.notEqual(hash, "correct horse battery staple");
  assert.equal(await verifyPassword("correct horse battery staple", hash), true);
});

test("rejects a different password without throwing", async () => {
  const hash = await hashPassword("correct horse battery staple");

  assert.equal(await verifyPassword("wrong password", hash), false);
});
