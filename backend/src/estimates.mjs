export async function createEstimateVersion(client, intakeId, input, { actorStaffAccountId }) {
  if (!Number.isInteger(input?.amountKrw) || input.amountKrw < 0 || !["draft", "accepted"].includes(input?.status)) { const error = new Error("invalid estimate"); error.code = "validation_error"; throw error; }
  await client.query("BEGIN");
  try {
    await client.query("SELECT id FROM intake WHERE id = $1 FOR UPDATE", [intakeId]);
    const version = await client.query("SELECT coalesce(max(version), 0) + 1 AS version FROM estimate WHERE intake_id = $1", [intakeId]);
    const result = await client.query(
      `INSERT INTO estimate (intake_id, status, amount_krw, version, is_mock, work_conditions, created_by_staff_account_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, version`,
      [intakeId, input.status, input.amountKrw, version.rows[0].version, Boolean(input.isMock), input.workConditions ?? {}, actorStaffAccountId],
    );
    await client.query("COMMIT");
    return { id: result.rows[0].id, version: result.rows[0].version };
  } catch (error) { await client.query("ROLLBACK"); throw error; }
}

export async function createBookingFromEstimate(client, estimateId, input, { actorStaffAccountId }) {
  if (!input?.startsAt || !input?.endsAt) { const error = new Error("booking times required"); error.code = "validation_error"; throw error; }
  await client.query("BEGIN");
  try {
    const estimate = await client.query("SELECT id, intake_id, status, is_mock FROM estimate WHERE id = $1 FOR UPDATE", [estimateId]);
    if (estimate.rowCount === 0 || estimate.rows[0].status !== "accepted" || estimate.rows[0].is_mock) { const error = new Error("estimate not bookable"); error.code = "not_bookable"; throw error; }
    const result = await client.query("INSERT INTO booking (estimate_id, status, starts_at, ends_at) VALUES ($1, 'scheduled', $2, $3) RETURNING id, status", [estimateId, input.startsAt, input.endsAt]);
    await client.query("UPDATE intake SET status = 'booking_pending', updated_at = now() WHERE id = $1", [estimate.rows[0].intake_id]);
    await client.query("INSERT INTO audit_event (actor_staff_account_id, action, entity_type, entity_id) VALUES ($1, 'booking.created', 'booking', $2)", [actorStaffAccountId, result.rows[0].id]);
    await client.query("COMMIT"); return { id: result.rows[0].id, status: result.rows[0].status };
  } catch (error) { await client.query("ROLLBACK"); if (error.code === "23505") error.code = "booking_exists"; throw error; }
}

export async function listEstimateVersions(client, intakeId) {
  const estimates = await client.query(
    `SELECT id, version, status, amount_krw, is_mock, work_conditions, created_at
       FROM estimate WHERE intake_id = $1 ORDER BY version DESC`,
    [intakeId],
  );
  return estimates.rows.map((estimate) => ({
    id: estimate.id,
    version: estimate.version,
    status: estimate.status,
    amountKrw: estimate.amount_krw,
    isMock: estimate.is_mock,
    workConditions: estimate.work_conditions,
    createdAt: estimate.created_at.toISOString(),
  }));
}
