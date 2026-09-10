import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { createServer } from "../src/server.mjs";

test("returns a dependency-safe health response", async (t) => {
  const server = createServer({ client: {} });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.close();
    await once(server, "close");
  });

  const response = await fetch(`http://127.0.0.1:${server.address().port}/health`);

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: "ok" });
});

test("propagates a safe request ID and logs only request metadata", async (t) => {
  const events = [];
  const server = createServer({ client: {}, logger: { info(entry) { events.push(entry); } } });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => { server.close(); await once(server, "close"); });

  const response = await fetch(`http://127.0.0.1:${server.address().port}/health?phone=01012345678`, { headers: { "x-request-id": "trace-12345" } });

  assert.equal(response.headers.get("x-request-id"), "trace-12345");
  assert.deepEqual(events.map(({ durationMs, ...event }) => event), [{ requestId: "trace-12345", method: "GET", path: "/health", status: 200 }]);
  assert.equal(typeof events[0].durationMs, "number");
  assert.equal(JSON.stringify(events).includes("01012345678"), false);
});
