function invalid(message = 'invalid resource') { const error = new Error(message); error.code = 'validation_error'; return error; }
function validId(value) { return (Number.isInteger(value) && value > 0) || (typeof value === 'string' && /^[1-9]\d*$/.test(value)); }

export async function createTeam(client, input) {
  if (typeof input?.name !== 'string' || !input.name.trim()) throw invalid();
  const { rows: [team] } = await client.query('INSERT INTO team (name) VALUES ($1) RETURNING id,name,is_active', [input.name.trim()]);
  return { id: team.id, name: team.name, isActive: team.is_active };
}

export async function getTeam(client, teamId) {
  if (!validId(teamId)) throw invalid();
  const { rows: [team] } = await client.query('SELECT id,name,is_active,created_at FROM team WHERE id=$1', [teamId]);
  if (!team) return null;
  const { rows: members } = await client.query('SELECT s.id,s.email,s.role,s.is_active,tm.joined_at FROM team_member tm JOIN staff_account s ON s.id=tm.staff_account_id WHERE tm.team_id=$1 ORDER BY tm.joined_at,s.id', [teamId]);
  return { id: team.id, name: team.name, isActive: team.is_active, createdAt: team.created_at, members: members.map((member) => ({ id: member.id, email: member.email, role: member.role, isActive: member.is_active, joinedAt: member.joined_at })) };
}

export async function addTeamMember(client, teamId, input) {
  if (!validId(teamId) || !validId(input?.staffAccountId)) throw invalid();
  await client.query('BEGIN'); try { const team=await client.query('SELECT id FROM team WHERE id=$1 FOR UPDATE',[teamId]); if(!team.rowCount){const error=new Error('not found');error.code='not_found';throw error;} const staff=await client.query('SELECT id FROM staff_account WHERE id=$1 AND is_active=true',[input.staffAccountId]); if(!staff.rowCount){const error=new Error('staff not found');error.code='staff_not_found';throw error;} const { rows: [member] }=await client.query('INSERT INTO team_member (team_id,staff_account_id) VALUES ($1,$2) ON CONFLICT (team_id,staff_account_id) DO NOTHING RETURNING staff_account_id,joined_at',[teamId,input.staffAccountId]); await client.query('COMMIT'); return { staffAccountId: Number(input.staffAccountId), added: Boolean(member), joinedAt: member?.joined_at ?? null }; } catch(error) { await client.query('ROLLBACK'); throw error; }
}

export async function removeTeamMember(client, teamId, staffAccountId) {
  if (!validId(teamId) || !validId(staffAccountId)) throw invalid();
  const result=await client.query('DELETE FROM team_member WHERE team_id=$1 AND staff_account_id=$2',[teamId,staffAccountId]);
  if (!result.rowCount) { const error=new Error('not found'); error.code='not_found'; throw error; }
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
