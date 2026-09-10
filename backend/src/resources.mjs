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
