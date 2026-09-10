function pagination(input) {
  const page = Number.isInteger(input?.page) && input.page > 0 ? input.page : 1;
  const pageSize = Number.isInteger(input?.pageSize) && input.pageSize > 0
    ? Math.min(input.pageSize, 100)
    : 20;
  return { page, pageSize };
}

function validateManualInput(input) {
  const fields = {};
  if (typeof input?.name !== "string" || !input.name.trim()) fields.name = "required";
  if (typeof input?.phone !== "string" || !/^\d{9,15}$/.test(input.phone)) fields.phone = "invalid";
  if (typeof input?.originSummary !== "string" || !input.originSummary.trim()) fields.originSummary = "required";
  if (typeof input?.destinationSummary !== "string" || !input.destinationSummary.trim()) fields.destinationSummary = "required";
  if (!["studio", "household", "storage", "office"].includes(input?.moveType)) fields.moveType = "invalid";
  if (!["xs", "s", "m", "l"].includes(input?.moveSize)) fields.moveSize = "invalid";
  if (input?.requestedDate !== null && (typeof input?.requestedDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(input.requestedDate))) fields.requestedDate = "invalid";
  if (!["phone", "walk_in"].includes(input?.channel)) fields.channel = "invalid";
  if (typeof input?.consentBasis !== "string" || !input.consentBasis.trim()) fields.consentBasis = "required";
  if (Object.keys(fields).length) {
    const error = new Error("invalid manual intake input");
    error.code = "validation_error";
    error.fields = fields;
    throw error;
  }
}

export async function createManualIntake(client, input, { actorStaffAccountId }) {
  validateManualInput(input);
  await client.query("BEGIN");
  try {
    const { rows: [customer] } = await client.query(
      "INSERT INTO customer (full_name, phone) VALUES ($1, $2) RETURNING id",
      [input.name.trim(), input.phone],
    );
    const { rows: [intake] } = await client.query(
      `INSERT INTO intake (
        customer_id, status, origin_summary, destination_summary, move_type, move_size, requested_date,
        channel, registered_by_staff_account_id, consent_basis, consent_version, consented_at
      ) VALUES ($1, 'new', $2, $3, $4, $5, $6, $7, $8, $9, 'manual', now()) RETURNING id`,
      [customer.id, input.originSummary, input.destinationSummary, input.moveType, input.moveSize,
        input.requestedDate, input.channel, actorStaffAccountId, input.consentBasis.trim()],
    );
    const intakeNumber = `INT-${intake.id}`;
    await client.query("UPDATE intake SET intake_number = $2 WHERE id = $1", [intake.id, intakeNumber]);
    await client.query(
      `INSERT INTO audit_event (actor_staff_account_id, action, entity_type, entity_id, after_data)
       VALUES ($1, 'intake.manually_created', 'intake', $2, $3)`,
      [actorStaffAccountId, intake.id, { channel: input.channel, consentBasis: input.consentBasis.trim() }],
    );
    await client.query("COMMIT");
    return { intakeId: `intake_${intake.id}`, intakeNumber, status: "new" };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

export async function listAdminIntakes(client, input = {}) {
  const { page, pageSize } = pagination(input);
  const query = typeof input.query === "string" && input.query.trim() ? `%${input.query.trim()}%` : null;
  const status = typeof input.status === "string" && input.status ? input.status : null;
  const assigneeId = Number.isInteger(input.assigneeId) && input.assigneeId > 0 ? input.assigneeId : null;
  const from = typeof input.from === "string" && input.from ? input.from : null;
  const to = typeof input.to === "string" && input.to ? input.to : null;
  const values = [query, status, assigneeId, from, to];
  const where = `
    i.is_demo = false
    AND ($1::text IS NULL OR i.intake_number ILIKE $1 OR c.full_name ILIKE $1 OR c.phone ILIKE $1)
    AND ($2::text IS NULL OR i.status = $2)
    AND ($3::bigint IS NULL OR i.assigned_staff_account_id = $3)
    AND ($4::date IS NULL OR i.requested_date >= $4::date)
    AND ($5::date IS NULL OR i.requested_date <= $5::date)`;
  const count = await client.query(
    `SELECT count(*)::integer AS total
       FROM intake i
       JOIN customer c ON c.id = i.customer_id
      WHERE ${where}`,
    values,
  );
  const rows = await client.query(
    `SELECT i.id, i.intake_number, i.status, c.full_name, c.phone, i.move_type,
            i.origin_summary, i.destination_summary, i.requested_date::text AS requested_date, i.channel,
            a.id AS assignee_id, a.email AS assignee_email
       FROM intake i
       JOIN customer c ON c.id = i.customer_id
       LEFT JOIN staff_account a ON a.id = i.assigned_staff_account_id
      WHERE ${where}
      ORDER BY i.created_at DESC, i.id DESC
      LIMIT $6 OFFSET $7`,
    [...values, pageSize, (page - 1) * pageSize],
  );
  return {
    page,
    pageSize,
    total: count.rows[0].total,
    items: rows.rows.map((row) => ({
      id: `intake_${row.id}`,
      intakeNumber: row.intake_number,
      status: row.status,
      customer: { name: row.full_name, phone: row.phone },
      moveType: row.move_type,
      originSummary: row.origin_summary,
      destinationSummary: row.destination_summary,
      requestedDate: row.requested_date,
      assignee: row.assignee_id ? { id: row.assignee_id, email: row.assignee_email } : null,
      channel: row.channel,
    })),
  };
}
