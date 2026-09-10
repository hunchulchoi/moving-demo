import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createServer } from '../src/server.mjs';

async function request(client) {
  const server = createServer({ client }); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  try { return await fetch(`http://127.0.0.1:${server.address().port}/ready`); } finally { server.close(); await once(server, 'close'); }
}

test('reports ready only when PostgreSQL responds', async () => {
  const ready = await request({ query: async () => ({ rows: [{ ok: 1 }] }) });
  const unavailable = await request({ query: async () => { throw new Error('database unavailable'); } });
  assert.deepEqual(await ready.json(), { status: 'ready' }); assert.equal(ready.status, 200);
  assert.deepEqual(await unavailable.json(), { status: 'unavailable' }); assert.equal(unavailable.status, 503);
});
