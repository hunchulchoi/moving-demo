function invalid() { const error = new Error('invalid schedule'); error.code = 'validation_error'; return error; }
export async function scheduleBooking(client, bookingId, input, { actorStaffAccountId } = {}) {
  const startsAt = new Date(input?.startsAt); const endsAt = new Date(input?.endsAt);
  if ((!Number.isInteger(input?.teamId) && !(typeof input?.teamId === 'string' && /^[1-9]\d*$/.test(input.teamId))) || (!Number.isInteger(input?.vehicleId) && !(typeof input?.vehicleId === 'string' && /^[1-9]\d*$/.test(input.vehicleId))) || Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()) || endsAt <= startsAt || typeof input?.reason !== 'string' || !input.reason.trim()) throw invalid();
  await client.query('BEGIN');
  try {
    const booking = await client.query("SELECT id FROM booking WHERE id=$1 AND status IN ('scheduled','assigned') FOR UPDATE", [bookingId]); if (!booking.rowCount) { const error = new Error('not schedulable'); error.code = 'not_schedulable'; throw error; }
    await client.query('SELECT pg_advisory_xact_lock($1)', [String(input.teamId)]); await client.query('SELECT pg_advisory_xact_lock($1)', [`-${input.vehicleId}`]);
    const team = await client.query('SELECT id FROM team WHERE id=$1 AND is_active=true', [input.teamId]); const vehicle = await client.query('SELECT id FROM vehicle WHERE id=$1 AND is_active=true', [input.vehicleId]); if (!team.rowCount || !vehicle.rowCount) { const error = new Error('resource unavailable'); error.code = 'resource_unavailable'; throw error; }
    const overlap = await client.query(`SELECT b.id FROM booking b JOIN booking_assignment ba ON ba.booking_id=b.id WHERE b.id<>$1 AND b.status IN ('scheduled','assigned','in_progress') AND b.starts_at < $3 AND b.ends_at > $2 AND (ba.team_id=$4 OR ba.vehicle_id=$5) LIMIT 1`, [bookingId, startsAt, endsAt, input.teamId, input.vehicleId]);
    const downtime = await client.query(`SELECT 1 FROM team_unavailability WHERE team_id=$1 AND starts_at<$3 AND ends_at>$2 UNION ALL SELECT 1 FROM vehicle_unavailability WHERE vehicle_id=$4 AND starts_at<$3 AND ends_at>$2 LIMIT 1`, [input.teamId, startsAt, endsAt, input.vehicleId]);
    if (overlap.rowCount || downtime.rowCount) { const error = new Error('schedule conflict'); error.code = 'schedule_conflict'; throw error; }
    const before = await client.query('SELECT status,starts_at,ends_at FROM booking WHERE id=$1', [bookingId]); await client.query('DELETE FROM booking_assignment WHERE booking_id=$1', [bookingId]); await client.query('INSERT INTO booking_assignment (booking_id,team_id,vehicle_id) VALUES ($1,$2,$3)', [bookingId, input.teamId, input.vehicleId]); await client.query("UPDATE booking SET starts_at=$2,ends_at=$3,status='assigned',updated_at=now() WHERE id=$1", [bookingId, startsAt, endsAt]); await client.query("INSERT INTO audit_event (actor_staff_account_id,action,entity_type,entity_id,reason,before_data,after_data) VALUES ($1,'booking.scheduled','booking',$2,$3,$4,$5)", [actorStaffAccountId ?? null, bookingId, input.reason.trim(), before.rows[0], { status: 'assigned', startsAt, endsAt, teamId: input.teamId, vehicleId: input.vehicleId }]);
    await client.query('COMMIT'); return { id: String(bookingId), status: 'assigned' };
  } catch (error) { await client.query('ROLLBACK'); throw error; }
}

export async function transitionBookingStatus(client, bookingId, input, { actorStaffAccountId } = {}) {
  const allowed = { assigned: ['in_progress', 'cancelled'], in_progress: ['completed', 'cancelled'], scheduled: ['cancelled'] };
  if (!['in_progress','completed','cancelled'].includes(input?.status) || typeof input?.reason !== 'string' || !input.reason.trim()) throw invalid();
  await client.query('BEGIN');
  try {
    const booking = await client.query('SELECT status FROM booking WHERE id=$1 FOR UPDATE', [bookingId]); if (!booking.rowCount) { const error = new Error('not found'); error.code = 'not_found'; throw error; }
    const before = booking.rows[0]; if (!allowed[before.status]?.includes(input.status)) { const error = new Error('invalid transition'); error.code = 'invalid_transition'; throw error; }
    await client.query('UPDATE booking SET status=$2,updated_at=now() WHERE id=$1', [bookingId,input.status]); if (input.status === 'cancelled') await client.query('DELETE FROM booking_assignment WHERE booking_id=$1',[bookingId]); await client.query("INSERT INTO audit_event (actor_staff_account_id,action,entity_type,entity_id,reason,before_data,after_data) VALUES ($1,'booking.status_changed','booking',$2,$3,$4,$5)",[actorStaffAccountId ?? null,bookingId,input.reason.trim(),{status:before.status},{status:input.status}]); await client.query('COMMIT'); return { id: String(bookingId), status: input.status };
  } catch (error) { await client.query('ROLLBACK'); throw error; }
}
