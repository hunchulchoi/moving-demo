import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("active estimate steps show mascot prompts alongside their choices", async () => {
  const css = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");

  assert.match(css, /\.chat-layout > \.chat-mascot \{ align-self: start; margin-top: 4px; \}/);
  assert.doesNotMatch(css, /\.chat-layout > \.chat-mascot,\s*\.chat-body > \.bot-bubble \{ display: none; \}/);
  assert.match(css, /\.chat-layout \{[^}]*grid-template-columns: 40px minmax\(0, 1fr\);[^}]*gap: 4px;[^}]*align-items: start;/);
  assert.match(css, /\.chat-body > \.choice-row,\s*\.chat-follow > \.choice-row \{ margin-left: auto; margin-right: 0; \}/);
  assert.match(css, /\.chat-body > \.address-group \{[^}]*width: min\(100%, 32rem\);[^}]*margin-left: 12px;/);
});
