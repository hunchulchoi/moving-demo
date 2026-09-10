# Moving Service Backend Design

## Purpose

This design implements Plane issue MOVEUX-19, **Backend architecture and API
contract definition**, and establishes the foundation required by its
dependents. The system serves one moving company that operates multiple teams.
Times are stored as `timestamptz` and rendered in `Asia/Seoul`.

## Technology and deployment

The backend is a separate Node.js ESM service in `backend/`. It uses the
Node built-in HTTP server for the small existing codebase, `pg` for PostgreSQL,
and the AWS S3 SDK against the MinIO-compatible endpoint already configured in
the environment. Keeping it separate from the static landing and the existing
`mock-api/` lets the production API replace the demo through nginx without
turning public static assets into an application server.

The service reads only environment variable names already present in `.env`:
database connection settings, S3/MinIO endpoint and credentials, bucket name,
and public S3 URL. Secrets are never put in source, migrations, tests, logs,
or API responses. Health checks prove database connectivity without revealing
connection information.

## Boundaries

### Public API

Public endpoints only create and inspect resources owned by an opaque,
single-purpose token. They do not return staff identities, internal notes,
customer phone numbers, precise addresses, audit records, unapproved photos,
or storage keys. Initial public resource boundaries are:

| Resource | Purpose | Initial endpoint family |
| --- | --- | --- |
| intake | a customer request before qualification | `POST /api/v1/public/intakes` |
| estimate | an operator-created commercial proposal | token-scoped read only |
| booking | confirmed work and customer-facing state | token-scoped read only |
| review | one completed-booking review | token-scoped write/read |
| attachment | customer or field upload | pre-signed upload then token-scoped completion |

The existing mock estimate API remains a demo and is not a production contract.
Its replacement will be introduced behind a versioned path only after tests
prove the new contract.

### Staff API

Staff endpoints live under `/api/v1/admin`. Sessions identify a staff account;
authorization is enforced on the server for every protected request. Roles are
`admin` and `operator`: administrators manage staff, roles, and configuration;
operators can access operational resources but cannot change staff accounts or
roles. A disabled account invalidates all of its sessions.

Administrative changes create immutable audit events containing actor, action,
entity type/id, timestamp, reason when required, and safely redacted before/
after data. Audit data is never returned from public APIs.

## Data model

The first migration establishes the following relationship backbone. Additional
tables may be added in later migrations; prior migrations are never edited.

```text
staff_account --< staff_session
staff_account --< audit_event
team --< team_member >-- staff_account
team --< vehicle
customer --< intake --< estimate --< booking
booking --< booking_assignment >-- team
booking --< attachment
booking --0..1 review --< review_attachment >-- attachment
```

`customer` holds protected contact data. Public projections use a customer
display name derived at query time and never expose the original name, phone,
or detailed address. `attachment` stores object metadata only: owning entity,
purpose, bucket, object key, content type, byte size, checksum, uploader, and
created/deleted timestamps. MinIO holds bytes; PostgreSQL owns authorization
and lifecycle state.

State changes are explicit. Intake proceeds `received -> qualified -> closed`;
estimate proceeds `draft -> sent -> accepted|declined|expired`; booking
proceeds `scheduled -> assigned -> in_progress -> completed|cancelled`. A
transition validates the current state, runs in a transaction, and writes the
audit event before committing.

## API contract conventions

Every JSON response uses UTF-8. Validation failures return `422` with
`{ error: { code: "validation_error", fields: { field: "message" } } }`.
Authentication failures return `401`; authenticated but unauthorized requests
return `403`; unknown public resources return `404`; optimistic concurrency
conflicts return `409`. Server failures return a stable `500` code and no
internal error text.

Mutation endpoints accept an idempotency key. The database stores the key,
request fingerprint, resource id, and original response status/body. A replay
with the same fingerprint returns the original result; the same key with a
different request returns `409`.

## File uploads

The application generates short-lived, purpose- and owner-bound MinIO upload
URLs only after authorization and validates the callback/completion metadata.
Download URLs are generated only for resources the caller can read. Object
keys are generated server-side and contain no customer identifiers. Upload
completion verifies bucket/key ownership, permitted content type, size limit,
and checksum before an attachment becomes visible.

## Verification and rollout

Each backend change follows red-green-refactor: add an observable contract
test, observe its failure, add the smallest implementation, then run the full
backend test suite. PostgreSQL integration tests prefer a separate database
selected explicitly by `TEST_DATABASE_URL`. If the configured account cannot
create that database, each test creates a randomly named schema inside the
configured database, sets its `search_path`, and drops that schema with
`CASCADE` during cleanup. Integration tests require `RUN_DB_INTEGRATION=1` so
ordinary unit-test runs cannot modify PostgreSQL. MinIO integration tests use a
test-only bucket name.

Checkpoint commits group one independently verifiable behavior. Before a
checkpoint is committed, run its focused test, the full backend suite,
migrations against the test database, and `git diff --check`. A review from
agy and Cursor is requested before moving to the next Plane issue; any review
tool failure is recorded with its command output and does not silently change
the contract.
