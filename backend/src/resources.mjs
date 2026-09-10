function invalid(message = 'invalid resource') { const error = new Error(message); error.code = 'validation_error'; return error; }
function validId(value) { return (Number.isInteger(value) && value > 0) || (typeof value === 'string' && /^[1-9]\d*$/.test(value)); }

export async function createTeam(client, input) {
  if (typeof input?.name !== 'string' || !input.name.trim()) throw invalid();
  const { rows: [team] } = await client.query('INSERT INTO team (name) VALUES ($1) RETURNING id,name,is_active', [input.name.trim()]);
  return { id: team.id, name: team.name, isActive: team.is_active };
}

export async function createVehicle(client, input) {
  if (typeof input?.name !== 'string' || !input.name.trim() || typeof input?.plateNumber !== 'string' || !input.plateNumber.trim() || (input.teamId !== undefined && !validId(input.teamId))) throw invalid();
  const { rows: [vehicle] } = await client.query('INSERT INTO vehicle (team_id,name,plate_number) VALUES ($1,$2,$3) RETURNING id,team_id,name,plate_number,is_active', [input.teamId ?? null, input.name.trim(), input.plateNumber.trim()]);
  return { id: vehicle.id, teamId: vehicle.team_id, name: vehicle.name, plateNumber: vehicle.plate_number, isActive: vehicle.is_active };
}

export async function addTeamUnavailability(client, teamId, input) {
  const startsAt = new Date(input?.startsAt); const endsAt = new Date(input?.endsAt);
  if (!validId(teamId) || Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()) || endsAt <= startsAt || typeof input?.reason !== 'string' || !input.reason.trim()) throw invalid();
  const exists = await client.query('SELECT id FROM team WHERE id=$1', [teamId]); if (!exists.rowCount) { const error = new Error('not found'); error.code = 'not_found'; throw error; }
  const { rows: [period] } = await client.query('INSERT INTO team_unavailability (team_id,starts_at,ends_at,reason) VALUES ($1,$2,$3,$4) RETURNING id', [teamId, startsAt, endsAt, input.reason.trim()]);
  return { id: period.id };
}

export async function addVehicleUnavailability(client, vehicleId, input) {
  const startsAt = new Date(input?.startsAt); const endsAt = new Date(input?.endsAt);
  if (!validId(vehicleId) || Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()) || endsAt <= startsAt || typeof input?.reason !== 'string' || !input.reason.trim()) throw invalid();
  const exists = await client.query('SELECT id FROM vehicle WHERE id=$1', [vehicleId]); if (!exists.rowCount) { const error = new Error('not found'); error.code = 'not_found'; throw error; }
  const { rows: [period] } = await client.query('INSERT INTO vehicle_unavailability (vehicle_id,starts_at,ends_at,reason) VALUES ($1,$2,$3,$4) RETURNING id', [vehicleId, startsAt, endsAt, input.reason.trim()]);
  return { id: period.id };
}

export async function setTeamAvailability(client, teamId, input, { actorStaffAccountId }) {
  if (!validId(teamId) || typeof input?.isActive !== 'boolean' || typeof input?.reason !== 'string' || !input.reason.trim()) throw invalid();
  await client.query('BEGIN');try{const team=await client.query('SELECT is_active FROM team WHERE id=$1 FOR UPDATE',[teamId]);if(!team.rowCount){const error=new Error('not found');error.code='not_found';throw error;}const affected=await client.query("SELECT count(*)::int AS count FROM booking_assignment ba JOIN booking b ON b.id=ba.booking_id WHERE ba.team_id=$1 AND b.status IN ('scheduled','assigned','in_progress')",[teamId]);await client.query('UPDATE team SET is_active=$2 WHERE id=$1',[teamId,input.isActive]);await client.query("INSERT INTO audit_event (actor_staff_account_id,action,entity_type,entity_id,reason,before_data,after_data) VALUES ($1,'team.availability_changed','team',$2,$3,$4,$5)",[actorStaffAccountId,teamId,input.reason.trim(),{isActive:team.rows[0].is_active},{isActive:input.isActive}]);await client.query('COMMIT');return{affectedBookingCount:affected.rows[0].count};}catch(error){await client.query('ROLLBACK');throw error;}
}

export async function setVehicleAvailability(client, vehicleId, input, { actorStaffAccountId }) {
  if (!validId(vehicleId) || typeof input?.isActive !== 'boolean' || typeof input?.reason !== 'string' || !input.reason.trim()) throw invalid();
  await client.query('BEGIN'); try { const vehicle=await client.query('SELECT is_active FROM vehicle WHERE id=$1 FOR UPDATE',[vehicleId]); if(!vehicle.rowCount){const error=new Error('not found');error.code='not_found';throw error;} const affected=await client.query("SELECT count(*)::int AS count FROM booking_assignment ba JOIN booking b ON b.id=ba.booking_id WHERE ba.vehicle_id=$1 AND b.status IN ('scheduled','assigned','in_progress')",[vehicleId]); await client.query('UPDATE vehicle SET is_active=$2 WHERE id=$1',[vehicleId,input.isActive]); await client.query("INSERT INTO audit_event (actor_staff_account_id,action,entity_type,entity_id,reason,before_data,after_data) VALUES ($1,'vehicle.availability_changed','vehicle',$2,$3,$4,$5)",[actorStaffAccountId,vehicleId,input.reason.trim(),{isActive:vehicle.rows[0].is_active},{isActive:input.isActive}]); await client.query('COMMIT'); return { affectedBookingCount: affected.rows[0].count }; } catch(error) { await client.query('ROLLBACK'); throw error; }
}
