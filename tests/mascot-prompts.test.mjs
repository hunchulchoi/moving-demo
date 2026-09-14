import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("active estimate steps show mascot prompts alongside their choices", async () => {
  const css = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");

  assert.match(css, /\.chat-layout > \.chat-mascot \{ align-self: start; margin-top: 4px; \}/);
  assert.doesNotMatch(css, /\.chat-layout > \.chat-mascot,\s*\.chat-body > \.bot-bubble \{ display: none; \}/);
  assert.match(css, /\.chat-layout \{[^}]*grid-template-columns: 40px minmax\(0, 1fr\);[^}]*gap: 4px;[^}]*align-items: start;/);
  assert.match(css, /\.chat-body > \.choice-row,\s*\.chat-follow > \.choice-row \{ margin-left: auto; margin-right: 0; \}/);
  assert.match(css, /\.chat-body > \.address-group \{[^}]*width: 100%;[^}]*min-width: 0;/);
});

test("choice advancement does not call a missing reply helper", async () => {
  const app = await readFile(new URL("../src/app.js", import.meta.url), "utf8");
  assert.doesNotMatch(app, /advanceStep\(currentUserReply\(\)\)/);
  assert.match(app, /nextMove === "advance"[\s\S]*advanceStep\(\);/);
});

test("phone input formats mobile numbers as the user types", async () => {
  const app = await readFile(new URL("../src/app.js", import.meta.url), "utf8");
  assert.match(app, /const formatPhoneNumber = \(value\) =>/);
  assert.match(app, /replace\(\/\\D\/g, ""\)\.slice\(0, 11\)/);
  assert.match(app, /phoneInput\.addEventListener\("input"/);
});

test("phone input validates the masked format", async () => {
  const html = await readFile(new URL("../src/index.html", import.meta.url), "utf8");
  assert.match(html, /name="phone"[^>]*maxlength="13"/);
  assert.match(html, /name="phone"[^>]*pattern="01\[0-9\]-\\d\{3,4\}-\\d\{4\}"/);
});

test("invalid contact fields are marked and shaken", async () => {
  const app = await readFile(new URL("../src/app.js", import.meta.url), "utf8");
  const css = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  assert.match(app, /const markFieldInvalid = \(field\) =>/);
  assert.match(app, /const validateCurrentStep = \(\) =>/);
  assert.match(app, /reportStepProblems\(problems\)/);
  assert.match(app, /if \(field\) setFieldError\(field, message\)/);
  assert.match(css, /input\[aria-invalid="true"\][\s\S]*border-color: #c62828/);
  assert.match(css, /\.input-shake \{ animation: input-shake/);
});

test("selected move type is shown as an answer bubble before the size prompt", async () => {
  const html = await readFile(new URL("../src/index.html", import.meta.url), "utf8");
  const app = await readFile(new URL("../src/app.js", import.meta.url), "utf8");
  assert.match(html, /class="user-bubble choice-answer" data-answer="moveType" hidden/);
  assert.match(app, /const choiceAnswers = \[\.\.\.form\.querySelectorAll\("\[data-answer\]"\)\];/);
  assert.match(app, /answer\.textContent = field\?\.value \|\| "";/);
});

test("deleting a saved draft leaves the estimate modal closed", async () => {
  const app = await readFile(new URL("../src/app.js", import.meta.url), "utf8");
  assert.match(app, /if \(!shouldRestore\) \{[\s\S]*clearDraft\(\);[\s\S]*syncEstimateHash\(false\);[\s\S]*closeEstimate\(\);/);
});
