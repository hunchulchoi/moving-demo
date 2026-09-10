import { createHash } from "node:crypto";

const scope = "public_intake";

function fingerprint(input) {
  return createHash("sha256").update(JSON.stringify(input)).digest("hex");
}

export async function createPublicIntake(client, input, { idempotencyKey }) {
  const requestFingerprint = fingerprint(input);
  await client.query("BEGIN");
  try {
    const existing = await client.query(
      `SELECT request_fingerprint, response_body
         FROM idempotency_record
        WHERE scope = $1 AND idempotency_key = $2
        FOR UPDATE`,
      [scope, idempotencyKey],
    );
    if (existing.rowCount > 0) {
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
      `INSERT INTO intake (customer_id, status, origin_summary, destination_summary, requested_date)
       VALUES ($1, 'received', $2, $3, $4)
       RETURNING id`,
      [customer.id, input.originSummary, input.destinationSummary, input.requestedDate],
    );
    const response = { intakeId: `intake_${intake.id}`, status: "received" };
    await client.query(
      `INSERT INTO idempotency_record (
        scope, idempotency_key, request_fingerprint, response_status, response_body
      ) VALUES ($1, $2, $3, $4, $5)`,
      [scope, idempotencyKey, requestFingerprint, 201, response],
    );
    await client.query("COMMIT");
    return response;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}
