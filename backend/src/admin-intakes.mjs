function pagination(input) {
  const page = Number.isInteger(input?.page) && input.page > 0 ? input.page : 1;
  const pageSize = Number.isInteger(input?.pageSize) && input.pageSize > 0
    ? Math.min(input.pageSize, 100)
    : 20;
  return { page, pageSize };
}
function maskPhone(phone) { return phone.length <= 4 ? '*'.repeat(phone.length) : `${phone.slice(0, 3)}${'*'.repeat(Math.max(1, phone.length - 7))}${phone.slice(-4)}`; }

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

export async function transitionIntakeStatus(client, intakeId, input, { actorStaffAccountId }) {
  const allowedStatuses = new Set(["new", "consulting", "estimate_proposed", "on_hold", "completed", "closed"]);
  if (!allowedStatuses.has(input?.status) || !Number.isInteger(input?.version) || input.version < 0) {
    const error = new Error("invalid intake status transition");
    error.code = "validation_error";
    throw error;
  }
  if (["on_hold", "closed"].includes(input.status) && (typeof input.reason !== "string" || !input.reason.trim())) {
    const error = new Error("reason is required");
    error.code = "validation_error";
    throw error;
  }
  await client.query("BEGIN");
  try {
    const current = await client.query(
      "SELECT status, version FROM intake WHERE id = $1 FOR UPDATE",
      [intakeId],
    );
    if (current.rowCount === 0 || current.rows[0].version !== input.version) {
      const error = new Error("intake version conflict");
      error.code = "version_conflict";
      throw error;
    }
    const result = await client.query(
      `UPDATE intake SET status = $2, version = version + 1, updated_at = now()
        WHERE id = $1 AND version = $3
        RETURNING status, version`,
      [intakeId, input.status, input.version],
    );
    await client.query(
      `INSERT INTO audit_event (actor_staff_account_id, action, entity_type, entity_id, reason, before_data, after_data)
       VALUES ($1, 'intake.status_changed', 'intake', $2, $3, $4, $5)`,
      [actorStaffAccountId, intakeId, input.reason?.trim() || null,
        { status: current.rows[0].status, version: current.rows[0].version }, { status: result.rows[0].status, version: result.rows[0].version }],
    );
    await client.query("COMMIT");
    return { id: `intake_${intakeId}`, status: result.rows[0].status, version: result.rows[0].version };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

export async function assignIntake(client, intakeId, input, { actorStaffAccountId }) {
  if (!Number.isInteger(input?.assigneeId) || !Number.isInteger(input?.version) || input.version < 0) {
    const error = new Error("invalid assignment"); error.code = "validation_error"; throw error;
  }
  await client.query("BEGIN");
  try {
    const current = await client.query("SELECT assigned_staff_account_id, next_contact_at, version FROM intake WHERE id = $1 FOR UPDATE", [intakeId]);
    const assignee = await client.query("SELECT id FROM staff_account WHERE id = $1 AND is_active = true", [input.assigneeId]);
    if (current.rowCount === 0 || current.rows[0].version !== input.version || assignee.rowCount === 0) {
      const error = new Error("assignment conflict"); error.code = current.rowCount && assignee.rowCount ? "version_conflict" : "not_found"; throw error;
    }
    const updated = await client.query(
      "UPDATE intake SET assigned_staff_account_id = $2, next_contact_at = $3, version = version + 1, updated_at = now() WHERE id = $1 RETURNING version",
      [intakeId, input.assigneeId, input.nextContactAt],
    );
    await client.query(
      "INSERT INTO audit_event (actor_staff_account_id, action, entity_type, entity_id, before_data, after_data) VALUES ($1, 'intake.assigned', 'intake', $2, $3, $4)",
      [actorStaffAccountId, intakeId, { assigneeId: current.rows[0].assigned_staff_account_id, version: current.rows[0].version }, { assigneeId: input.assigneeId, version: updated.rows[0].version }],
    );
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK"); throw error; }
}

export async function addConsultationNote(client, intakeId, input, { actorStaffAccountId }) {
  if (typeof input?.body !== "string" || !input.body.trim()) { const error = new Error("note is required"); error.code = "validation_error"; throw error; }
  await client.query("BEGIN");
  try {
    await client.query("INSERT INTO consultation_note (intake_id, author_staff_account_id, body) VALUES ($1, $2, $3)", [intakeId, actorStaffAccountId, input.body.trim()]);
    await client.query("INSERT INTO audit_event (actor_staff_account_id, action, entity_type, entity_id) VALUES ($1, 'intake.note_added', 'intake', $2)", [actorStaffAccountId, intakeId]);
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK"); throw error; }
}

export async function getAdminIntake(client, intakeId, { includeFullContact = false } = {}) {
  const intake = await client.query(
    `SELECT i.next_contact_at, a.id AS assignee_id, a.email AS assignee_email, c.full_name, c.phone
       FROM intake i JOIN customer c ON c.id=i.customer_id LEFT JOIN staff_account a ON a.id = i.assigned_staff_account_id WHERE i.id = $1 AND i.is_demo = false`, [intakeId],
  );
  if (intake.rowCount === 0) return null;
  const notes = await client.query(
    `SELECT n.body, a.id AS author_id, a.email AS author_email FROM consultation_note n JOIN staff_account a ON a.id = n.author_staff_account_id WHERE n.intake_id = $1 ORDER BY n.created_at, n.id`, [intakeId],
  );
  const history = await client.query(
    `SELECT e.action, e.reason, e.before_data, e.after_data, e.created_at,
            a.id AS actor_id, a.email AS actor_email
       FROM audit_event e LEFT JOIN staff_account a ON a.id = e.actor_staff_account_id
      WHERE e.entity_type = 'intake' AND e.entity_id = $1 ORDER BY e.id`,
    [intakeId],
  );
  const attachments = await client.query(
    "SELECT id, purpose, content_type, byte_size, created_at FROM attachment WHERE entity_type = 'intake' AND entity_id = $1 AND deleted_at IS NULL ORDER BY created_at, id",
    [intakeId],
  );
  const fieldRecords = await client.query(
    `SELECT fr.id, fr.status, fr.version, fr.updated_at
       FROM field_record fr
      WHERE fr.intake_id=$1
         OR fr.booking_id IN (SELECT b.id FROM booking b JOIN estimate e ON e.id=b.estimate_id WHERE e.intake_id=$1)
      ORDER BY fr.updated_at DESC, fr.id DESC`,
    [intakeId],
  );
  const row = intake.rows[0];
  return { customer: { name: row.full_name, phone: includeFullContact ? row.phone : maskPhone(row.phone) }, assignee: row.assignee_id ? { id: row.assignee_id, email: row.assignee_email } : null, nextContactAt: row.next_contact_at?.toISOString(), notes: notes.rows.map((note) => ({ body: note.body, author: { id: note.author_id, email: note.author_email } })), history: history.rows.map((event) => ({ action: event.action, reason: event.reason, before: event.before_data, after: event.after_data, createdAt: event.created_at.toISOString(), actor: event.actor_id ? { id: event.actor_id, email: event.actor_email } : null })), attachments: attachments.rows.map((attachment) => ({ id: attachment.id, purpose: attachment.purpose, contentType: attachment.content_type, byteSize: attachment.byte_size, createdAt: attachment.created_at.toISOString() })), fieldRecords: fieldRecords.rows.map((record) => ({ id: record.id, status: record.status, version: record.version, updatedAt: record.updated_at.toISOString() })) };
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
      customer: { name: row.full_name, phone: input.maskContacts ? maskPhone(row.phone) : row.phone },
      moveType: row.move_type,
      originSummary: row.origin_summary,
      destinationSummary: row.destination_summary,
      requestedDate: row.requested_date,
      assignee: row.assignee_id ? { id: row.assignee_id, email: row.assignee_email } : null,
      channel: row.channel,
    })),
  };
}
