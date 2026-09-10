import { createHash } from "node:crypto";

const scope = "public_intake";
const moveTypes = new Set(["studio", "household", "storage", "office"]);
const moveSizes = new Set(["xs", "s", "m", "l"]);

function fingerprint(input) {
  return createHash("sha256").update(JSON.stringify(input)).digest("hex");
}

function validateInput(input, idempotencyKey) {
  const fields = {};
  if (typeof input?.name !== "string" || !input.name.trim()) fields.name = "required";
  if (typeof input?.phone !== "string" || !/^\d{9,15}$/.test(input.phone)) fields.phone = "invalid";
  if (typeof input?.originSummary !== "string" || !input.originSummary.trim()) fields.originSummary = "required";
  if (typeof input?.originDetail !== "string" || !input.originDetail.trim()) fields.originDetail = "required";
  if (typeof input?.destinationSummary !== "string" || !input.destinationSummary.trim()) fields.destinationSummary = "required";
  if (typeof input?.destinationDetail !== "string" || !input.destinationDetail.trim()) fields.destinationDetail = "required";
  if (!moveTypes.has(input?.moveType)) fields.moveType = "invalid";
  if (!moveSizes.has(input?.moveSize)) fields.moveSize = "invalid";
  if (input?.requestedDate !== null && (typeof input?.requestedDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(input.requestedDate))) {
    fields.requestedDate = "invalid";
  }
  if (typeof input?.consentVersion !== "string" || !input.consentVersion.trim()) fields.consentVersion = "required";
  if (typeof idempotencyKey !== "string" || !idempotencyKey.trim()) fields.idempotencyKey = "required";
  if (Object.keys(fields).length > 0) {
    const error = new Error("invalid intake input");
    error.code = "validation_error";
    error.fields = fields;
    throw error;
  }
}

export async function createPublicIntake(client, input, { idempotencyKey }) {
  validateInput(input, idempotencyKey);
  const requestFingerprint = fingerprint(input);
  await client.query("BEGIN");
  try {
    const claim = await client.query(
      `INSERT INTO idempotency_record (
        scope, idempotency_key, request_fingerprint, response_status, response_body
      ) VALUES ($1, $2, $3, 0, $4)
      ON CONFLICT (scope, idempotency_key) DO NOTHING
      RETURNING id`,
      [scope, idempotencyKey, requestFingerprint, {}],
    );
    if (claim.rowCount === 0) {
      const existing = await client.query(
        `SELECT request_fingerprint, response_body
           FROM idempotency_record
          WHERE scope = $1 AND idempotency_key = $2
          FOR UPDATE`,
        [scope, idempotencyKey],
      );
      if (existing.rows[0].request_fingerprint !== requestFingerprint) {
        const error = new Error("idempotency key was reused with a different request");
        error.code = "idempotency_conflict";
        throw error;
      }
      await client.query("COMMIT");
      return existing.rows[0].response_body;
    }

    const { rows: [customer] } = await client.query(
      "INSERT INTO customer (full_name, phone) VALUES ($1, $2) RETURNING id",
      [input.name, input.phone],
    );
    const { rows: [intake] } = await client.query(
      `INSERT INTO intake (
        customer_id, status, origin_summary, origin_detail, destination_summary, destination_detail,
        move_type, move_size, requested_date, consent_version, consented_at
      ) VALUES ($1, 'received', $2, $3, $4, $5, $6, $7, $8, $9, now())
       RETURNING id`,
      [
        customer.id,
        input.originSummary,
        input.originDetail,
        input.destinationSummary,
        input.destinationDetail,
        input.moveType,
        input.moveSize,
        input.requestedDate,
        input.consentVersion,
      ],
    );
    const intakeNumber = `INT-${intake.id}`;
    await client.query("UPDATE intake SET intake_number = $2 WHERE id = $1", [intake.id, intakeNumber]);
    const response = { intakeId: `intake_${intake.id}`, intakeNumber, status: "received" };
    await client.query(
      `UPDATE idempotency_record
          SET response_status = 201, response_body = $3
        WHERE scope = $1 AND idempotency_key = $2`,
      [scope, idempotencyKey, response],
    );
    await client.query("COMMIT");
    return response;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}
