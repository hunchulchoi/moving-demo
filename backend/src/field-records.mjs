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

export async function addFieldMeasurement(client, fieldRecordId, input, { actorStaffAccountId }) {
  const dimensions = ['width','height','depth']; const provided = dimensions.filter((key) => input?.[key] !== undefined); const numeric = Object.fromEntries(provided.map((key) => [key, Number(input[key])]));
  if (!Number.isInteger(input?.expectedVersion) || input.expectedVersion < 0 || !['item','access'].includes(input?.category) || typeof input?.label !== 'string' || !input.label.trim() || !['cm','mm'].includes(input?.unit) || provided.some((key) => !Number.isFinite(numeric[key]) || numeric[key] <= 0) || (input.quantity !== undefined && (!Number.isInteger(input.quantity) || input.quantity <= 0)) || (!provided.length && input.quantity === undefined)) throw invalid();
  await client.query('BEGIN');
  try {
    const record = await client.query("SELECT version,status FROM field_record WHERE id=$1 FOR UPDATE",[fieldRecordId]); if(!record.rowCount){const error=new Error('not found');error.code='not_found';throw error;} if(record.rows[0].status!=='draft'){const error=new Error('not editable');error.code='not_editable';throw error;} if(record.rows[0].version!==input.expectedVersion){const error=new Error('version conflict');error.code='version_conflict';throw error;}
    const {rows:[measurement]}=await client.query('INSERT INTO field_measurement (field_record_id,category,label,quantity,width,height,depth,unit,note,measured_by_staff_account_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id',[fieldRecordId,input.category,input.label.trim(),input.quantity??null,numeric.width??null,numeric.height??null,numeric.depth??null,input.unit,input.note?.trim()||null,actorStaffAccountId]); const {rows:[updated]}=await client.query('UPDATE field_record SET version=version+1,updated_at=now() WHERE id=$1 RETURNING version',[fieldRecordId]); await client.query("INSERT INTO audit_event (actor_staff_account_id,action,entity_type,entity_id,after_data) VALUES ($1,'field_record.measurement_added','field_record',$2,$3)",[actorStaffAccountId,fieldRecordId,{measurementId:measurement.id}]); await client.query('COMMIT');return{id:measurement.id,version:updated.version};
  }catch(error){await client.query('ROLLBACK');throw error;}
}

export async function listFieldWork(client, { date, teamId } = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '') || (teamId !== undefined && !validId(teamId))) throw invalid();
  const result = await client.query(`SELECT b.id AS booking_id,i.intake_number,i.origin_summary,t.name AS team_name,b.status,fr.status AS field_record_status FROM booking b JOIN estimate e ON e.id=b.estimate_id JOIN intake i ON i.id=e.intake_id JOIN booking_assignment ba ON ba.booking_id=b.id JOIN team t ON t.id=ba.team_id LEFT JOIN field_record fr ON fr.booking_id=b.id WHERE i.is_demo=false AND b.status IN ('scheduled','assigned','in_progress') AND b.starts_at >= $1::date AND b.starts_at < ($1::date + interval '1 day') AND ($2::bigint IS NULL OR t.id=$2) ORDER BY b.starts_at,b.id`,[date,teamId??null]);
  return result.rows.map((row)=>({bookingId:row.booking_id,intakeNumber:row.intake_number,originSummary:row.origin_summary,teamName:row.team_name,status:row.status,fieldRecordStatus:row.field_record_status??null}));
}

export async function getFieldRecordDetail(client, fieldRecordId) {
  const record = await client.query('SELECT id,intake_id,booking_id,status,note,version,created_at,updated_at FROM field_record WHERE id=$1',[fieldRecordId]); if(!record.rowCount)return null;
  const row=record.rows[0]; const measurements=await client.query('SELECT id,category,label,quantity,width,height,depth,unit,note,measured_at FROM field_measurement WHERE field_record_id=$1 ORDER BY id',[fieldRecordId]); const attachments=await client.query("SELECT id,purpose,content_type,byte_size,created_at FROM attachment WHERE entity_type='field_record' AND entity_id=$1 AND deleted_at IS NULL ORDER BY id",[fieldRecordId]);
  return {id:row.id,intakeId:row.intake_id,bookingId:row.booking_id,status:row.status,note:row.note,version:row.version,createdAt:row.created_at.toISOString(),updatedAt:row.updated_at.toISOString(),measurements:measurements.rows.map((measurement)=>({id:measurement.id,category:measurement.category,label:measurement.label,quantity:measurement.quantity,width:measurement.width,height:measurement.height,depth:measurement.depth,unit:measurement.unit,note:measurement.note,measuredAt:measurement.measured_at.toISOString()})),attachments:attachments.rows.map((attachment)=>({id:attachment.id,purpose:attachment.purpose,contentType:attachment.content_type,byteSize:attachment.byte_size,createdAt:attachment.created_at.toISOString()}))};
}
