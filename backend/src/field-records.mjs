function invalid() { const error = new Error('invalid field record'); error.code = 'validation_error'; return error; }
function validId(value) { return (Number.isInteger(value) && value > 0) || (typeof value === 'string' && /^[1-9]\d*$/.test(value)); }
export async function createFieldRecord(client, input, { actorStaffAccountId }) {
  const hasIntake = validId(input?.intakeId); const hasBooking = validId(input?.bookingId);
  if (hasIntake === hasBooking || (input?.note !== undefined && typeof input.note !== 'string')) throw invalid();
  await client.query('BEGIN');
  try {
    if (hasIntake) { const exists=await client.query('SELECT id FROM intake WHERE id=$1 AND is_demo=false',[input.intakeId]); if(!exists.rowCount){const error=new Error('not found');error.code='not_found';throw error;} }
    if (hasBooking) { const exists=await client.query("SELECT b.id FROM booking b JOIN estimate e ON e.id=b.estimate_id JOIN intake i ON i.id=e.intake_id WHERE b.id=$1 AND b.status<>'cancelled' AND i.is_demo=false",[input.bookingId]); if(!exists.rowCount){const error=new Error('not found');error.code='not_found';throw error;} }
    const {rows:[record]}=await client.query('INSERT INTO field_record (intake_id,booking_id,note,author_staff_account_id) VALUES ($1,$2,$3,$4) RETURNING id,status,version',[hasIntake?input.intakeId:null,hasBooking?input.bookingId:null,input.note?.trim()||null,actorStaffAccountId]); await client.query("INSERT INTO audit_event (actor_staff_account_id,action,entity_type,entity_id,after_data) VALUES ($1,'field_record.created','field_record',$2,$3)",[actorStaffAccountId,record.id,{status:record.status}]); await client.query('COMMIT'); return {id:record.id,status:record.status,version:record.version};
  } catch(error){await client.query('ROLLBACK');if(error.code==='23505')error.code='record_exists';throw error;}
}
