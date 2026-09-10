function invalid() { const error = new Error('invalid calendar range'); error.code = 'validation_error'; return error; }
function parseDay(value) { if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw invalid(); const date = new Date(`${value}T00:00:00Z`); if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw invalid(); return value; }
function optionalId(value) { if (value === undefined) return null; if (!/^\d+$/.test(String(value)) || Number(value) < 1) throw invalid(); return Number(value); }

export async function listCalendarEvents(client, input = {}) {
  const from = parseDay(input.from); const to = parseDay(input.to); if (from > to) throw invalid();
  const teamId = optionalId(input.teamId); const assigneeId = optionalId(input.assigneeId);
  const consultation = await client.query(`WITH boundary AS (SELECT ($1::date::timestamp AT TIME ZONE 'Asia/Seoul') AS starts_at, (($2::date + 1)::timestamp AT TIME ZONE 'Asia/Seoul') AS ends_at)
    SELECT i.id,i.intake_number,i.status,i.next_contact_at,i.assigned_staff_account_id
      FROM intake i CROSS JOIN boundary b
     WHERE i.is_demo=false AND i.next_contact_at >= b.starts_at AND i.next_contact_at < b.ends_at
       AND ($3::bigint IS NULL OR i.assigned_staff_account_id=$3)
     ORDER BY i.next_contact_at,i.id`, [from, to, assigneeId]);
  const visits = await client.query(`SELECT i.id,i.intake_number,i.status,i.requested_date,i.assigned_staff_account_id
      FROM intake i
     WHERE i.is_demo=false AND i.requested_date >= $1::date AND i.requested_date <= $2::date
       AND ($3::bigint IS NULL OR i.assigned_staff_account_id=$3)
     ORDER BY i.requested_date,i.id`, [from, to, assigneeId]);
  const moves = await client.query(`WITH boundary AS (SELECT ($1::date::timestamp AT TIME ZONE 'Asia/Seoul') AS starts_at, (($2::date + 1)::timestamp AT TIME ZONE 'Asia/Seoul') AS ends_at)
    SELECT b.id,b.status,b.starts_at,b.ends_at,i.id AS intake_id,i.intake_number,ba.team_id,fr.id AS field_record_id,fr.status AS field_record_status,fr.updated_at AS field_record_updated_at
      FROM booking b JOIN estimate e ON e.id=b.estimate_id JOIN intake i ON i.id=e.intake_id JOIN booking_assignment ba ON ba.booking_id=b.id LEFT JOIN field_record fr ON fr.booking_id=b.id CROSS JOIN boundary d
     WHERE i.is_demo=false AND b.status IN ('scheduled','assigned','in_progress') AND b.starts_at < d.ends_at AND COALESCE(b.ends_at,b.starts_at) > d.starts_at
       AND ($3::bigint IS NULL OR ba.team_id=$3)
     ORDER BY b.starts_at,b.id`, [from, to, teamId]);
  const unassigned = await client.query(`WITH boundary AS (SELECT ($1::date::timestamp AT TIME ZONE 'Asia/Seoul') AS starts_at, (($2::date + 1)::timestamp AT TIME ZONE 'Asia/Seoul') AS ends_at)
    SELECT b.id, b.starts_at, b.ends_at, i.id AS intake_id, i.intake_number
      FROM booking b JOIN estimate e ON e.id=b.estimate_id JOIN intake i ON i.id=e.intake_id CROSS JOIN boundary d
     WHERE i.is_demo=false AND b.status='scheduled' AND b.starts_at < d.ends_at AND COALESCE(b.ends_at,b.starts_at) > d.starts_at
       AND NOT EXISTS (SELECT 1 FROM booking_assignment ba WHERE ba.booking_id=b.id)
       AND $3::bigint IS NULL AND ($4::bigint IS NULL OR i.assigned_staff_account_id=$4)
     ORDER BY b.starts_at,b.id`, [from, to, teamId, assigneeId]);
  const undated = await client.query(`SELECT i.id,i.intake_number,i.status,i.assigned_staff_account_id
      FROM intake i
     WHERE i.is_demo=false AND i.requested_date IS NULL AND i.next_contact_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM estimate e JOIN booking b ON b.estimate_id=e.id WHERE e.intake_id=i.id)
       AND ($1::bigint IS NULL OR i.assigned_staff_account_id=$1)
     ORDER BY i.created_at,i.id`, [assigneeId]);
  const events = [
    ...consultation.rows.map((row) => ({ type: 'consultation', intakeId: String(row.id), intakeNumber: row.intake_number, status: row.status, startsAt: row.next_contact_at, assigneeId: row.assigned_staff_account_id ? String(row.assigned_staff_account_id) : null })),
    ...visits.rows.map((row) => ({ type: 'visit', intakeId: String(row.id), intakeNumber: row.intake_number, status: row.status, date: row.requested_date, assigneeId: row.assigned_staff_account_id ? String(row.assigned_staff_account_id) : null })),
    ...moves.rows.map((row) => ({ type: 'move', bookingId: String(row.id), intakeId: String(row.intake_id), intakeNumber: row.intake_number, status: row.status, startsAt: row.starts_at, endsAt: row.ends_at, teamId: String(row.team_id), fieldRecord: row.field_record_id ? { id: String(row.field_record_id), status: row.field_record_status, updatedAt: row.field_record_updated_at } : null })),
  ].sort((left, right) => String(left.startsAt ?? left.date).localeCompare(String(right.startsAt ?? right.date)));
  return { timezone: 'Asia/Seoul', from, to, events, unassignedBookings: unassigned.rows.map((row) => ({ bookingId: String(row.id), intakeId: String(row.intake_id), intakeNumber: row.intake_number, startsAt: row.starts_at, endsAt: row.ends_at })), undatedIntakes: undated.rows.map((row) => ({ intakeId: String(row.id), intakeNumber: row.intake_number, status: row.status, assigneeId: row.assigned_staff_account_id ? String(row.assigned_staff_account_id) : null })) };
}
