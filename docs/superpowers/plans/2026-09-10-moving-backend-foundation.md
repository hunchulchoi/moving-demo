# Moving Backend Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement the durable backend foundation that Plane issues MOVEUX-19 and MOVEUX-20 require.

**Architecture:** A Node.js ESM API service in `backend/` owns PostgreSQL migrations, repositories, and HTTP contracts. PostgreSQL stores transactional business data and MinIO object metadata; object bytes remain in the configured S3-compatible service.

**Tech Stack:** Node.js, `node:test`, PostgreSQL, `pg`, AWS S3 SDK for MinIO.

**Spec:** `docs/superpowers/specs/2026-09-10-moving-backend-design.md`

## Global Constraints

- Keep `mock-api/` and the static site compatible and unchanged unless a later contract task explicitly integrates them.
- Never commit values from `.env`, credentials, URLs containing credentials, or real customer data.
- Run PostgreSQL integration tests only with `TEST_DATABASE_URL`; when account privileges prevent creating it, use a randomly named schema that the test creates and drops, and require `RUN_DB_INTEGRATION=1`.
- Store timestamps as `timestamptz`; use `Asia/Seoul` only for presentation and business-date calculations.
- Keep MinIO object bytes out of PostgreSQL and prevent public API responses from returning object keys or protected customer fields.
- Follow red-green-refactor and make one commit per completed task.

---

### Task 1: Create the backend package and configuration contract

**Files:**
- Create: `backend/package.json`
- Create: `backend/src/config.mjs`
- Create: `backend/test/config.test.mjs`

**Interfaces:**
- Consumes: `process.env.TEST_DATABASE_URL`, `process.env.DATABASE_URL`, and S3-compatible variable names.
- Produces: `loadConfig(env)` returning a validated, redacted-safe configuration object.

- [ ] **Step 1: Write the failing test**

```js
test('prefers the explicit test database URL', () => {
  const config = loadConfig({
    TEST_DATABASE_URL: 'postgres://test',
    DATABASE_URL: 'postgres://production',
    S3_ENDPOINT: 'http://minio.test:9000', S3_BUCKET: 'moving-test',
  });
  assert.equal(config.databaseUrl, 'postgres://test');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --prefix backend test -- test/config.test.mjs`

Expected: FAIL because `loadConfig` does not exist.

- [ ] **Step 3: Write minimal implementation**

```js
export function loadConfig(env) {
  const databaseUrl = env.TEST_DATABASE_URL ?? env.DATABASE_URL;
  if (!databaseUrl) throw new Error('database URL is required');
  return { databaseUrl, s3Endpoint: env.S3_ENDPOINT, s3Bucket: env.S3_BUCKET };
}
```

- [ ] **Step 4: Run the backend test suite**

Run: `npm --prefix backend test`

Expected: PASS with the production database URL never selected when a test URL exists.

- [ ] **Step 5: Commit**

```bash
git add backend/package.json backend/src/config.mjs backend/test/config.test.mjs
git commit -m "build(backend): add isolated configuration contract"
```

### Task 2: Add versioned PostgreSQL migrations and migration runner

**Files:**
- Create: `backend/migrations/001_backend_foundation.sql`
- Create: `backend/src/migrate.mjs`
- Create: `backend/test/migrate.integration.test.mjs`

**Interfaces:**
- Consumes: validated `databaseUrl` and ordered SQL files.
- Produces: `runMigrations(pool)` and a `schema_migrations` ledger.

- [ ] **Step 1: Write the failing integration test**

```js
test('records the foundation migration and creates staff accounts', async () => {
  await runMigrations(pool);
  const { rows } = await pool.query("select to_regclass('public.staff_account') as name");
  assert.equal(rows[0].name, 'staff_account');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `RUN_DB_INTEGRATION=1 node --test backend/test/migrate.integration.test.mjs`

Expected: FAIL because the migration runner and table do not exist.

- [ ] **Step 3: Write the minimal migration and runner**

Create an append-only SQL migration that creates `schema_migrations`,
`staff_account`, `staff_session`, `team`, `team_member`, `vehicle`,
`customer`, `intake`, `estimate`, `booking`, `booking_assignment`,
`attachment`, `review`, `review_attachment`, and `audit_event`; use primary
keys, foreign keys, check constraints for the
documented state machines, and `timestamptz` timestamps. The runner applies
each unapplied file inside a transaction and records its filename and checksum.

- [ ] **Step 4: Run migration verification**

Run: `TEST_DATABASE_URL=... npm --prefix backend test`

Expected: PASS; a second migration run is a no-op inside a randomly named test schema that is dropped after the test.

- [ ] **Step 5: Commit**

```bash
git add backend/migrations backend/src/migrate.mjs backend/test/migrate.integration.test.mjs
git commit -m "feat(backend): add durable operational schema"
```

### Task 3: Add authenticated staff sessions and role guards

**Files:**
- Create: `backend/src/auth/passwords.mjs`
- Create: `backend/src/auth/sessions.mjs`
- Create: `backend/src/http/admin-routes.mjs`
- Create: `backend/test/admin-auth.integration.test.mjs`

**Interfaces:**
- Consumes: `staff_account`, `staff_session`, request cookies, and role names `admin`/`operator`.
- Produces: session creation, invalidation, `requireStaff`, and `requireAdmin`.

- [ ] **Step 1: Write the failing test**

```js
test('blocks an operator from staff-management endpoints', async () => {
  const response = await requestAs(operator, 'POST', '/api/v1/admin/staff');
  assert.equal(response.status, 403);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `TEST_DATABASE_URL=... npm --prefix backend test -- test/admin-auth.integration.test.mjs`

Expected: FAIL because no protected route or session guard exists.

- [ ] **Step 3: Write the minimal implementation**

Use a server-side session table with securely generated opaque tokens and
expiry. Hash passwords with Node `crypto.scrypt`, compare them in constant time,
and invalidate sessions belonging to a disabled account. Return `401` for a
missing/invalid session and `403` for an authenticated non-admin.

- [ ] **Step 4: Run the backend test suite**

Run: `TEST_DATABASE_URL=... npm --prefix backend test`

Expected: PASS; missing session, disabled account, operator, and administrator behaviors are all covered.

- [ ] **Step 5: Commit**

```bash
git add backend/src/auth backend/src/http/admin-routes.mjs backend/test/admin-auth.integration.test.mjs
git commit -m "feat(backend): enforce staff roles and sessions"
```

### Task 4: Add protected attachment metadata and MinIO URL boundary

**Files:**
- Create: `backend/src/storage/attachments.mjs`
- Create: `backend/src/storage/s3-client.mjs`
- Create: `backend/test/attachments.integration.test.mjs`

**Interfaces:**
- Consumes: authorized owner, attachment purpose, MIME type, size, checksum, and S3 configuration.
- Produces: an opaque attachment id and a short-lived presigned upload URL; public serializers omit object keys.

- [ ] **Step 1: Write the failing test**

```js
test('does not expose an attachment object key through a public projection', async () => {
  const attachment = await createAttachment(input);
  assert.equal(Object.hasOwn(toPublicAttachment(attachment), 'objectKey'), false);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --prefix backend test -- test/attachments.integration.test.mjs`

Expected: FAIL because attachment creation and projection do not exist.

- [ ] **Step 3: Write the minimal implementation**

Generate server-side random object keys, persist metadata in PostgreSQL, and
generate MinIO presigned URLs only after authorization. Enforce allowlisted
content types, size caps, checksum validation, and owner/purpose binding.

- [ ] **Step 4: Run the backend test suite**

Run: `TEST_DATABASE_URL=... npm --prefix backend test`

Expected: PASS; unauthorised access and metadata leakage are rejected.

- [ ] **Step 5: Commit**

```bash
git add backend/src/storage backend/test/attachments.integration.test.mjs
git commit -m "feat(backend): add protected attachment metadata"
```

### Task 5: Publish API contracts and deployment checks

**Files:**
- Create: `backend/docs/openapi.yaml`
- Create: `backend/test/http-contract.test.mjs`
- Modify: `README.md`

**Interfaces:**
- Consumes: public and administrative HTTP handlers.
- Produces: versioned API documentation and a health endpoint suitable for deployment checks.

- [ ] **Step 1: Write the failing test**

```js
test('health reports only dependency readiness', async () => {
  const response = await fetch(`${base}/health`);
  assert.deepEqual(await response.json(), { status: 'ok' });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --prefix backend test -- test/http-contract.test.mjs`

Expected: FAIL because the API server has no health endpoint.

- [ ] **Step 3: Write the minimal implementation**

Add `/health`, request-id propagation, stable error serialization, and OpenAPI
descriptions for the defined public and admin boundaries. Document local test
database and MinIO setup without writing real credentials into the repository.

- [ ] **Step 4: Run complete verification**

Run: `TEST_DATABASE_URL=... npm --prefix backend test && git diff --check`

Expected: PASS with no sensitive values in tracked files.

- [ ] **Step 5: Commit**

```bash
git add backend/docs/openapi.yaml backend/test/http-contract.test.mjs README.md
git commit -m "docs(backend): publish foundation API contract"
```
