import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("active estimate steps show mascot prompts alongside their choices", async () => {
  const css = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");

  assert.match(css, /\.chat-layout \{[^}]*grid-template-columns: 48px minmax\(0, 1fr\);/);
  assert.match(css, /\.chat-layout > \.chat-mascot \{ align-self: end; \}/);
  assert.doesNotMatch(css, /\.chat-layout > \.chat-mascot,\s*\.chat-body > \.bot-bubble \{ display: none; \}/);
});
