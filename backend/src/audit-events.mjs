function redact(value) {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([key]) => !/(phone|contact)/i.test(key)).map(([key, nested]) => [key, redact(nested)]));
  return value;
}
export async function listAuditEvents(client, { action } = {}) {
  const result = await client.query(`SELECT e.action,e.entity_type,e.entity_id,e.reason,e.before_data,e.after_data,e.created_at,s.email AS actor_email FROM audit_event e LEFT JOIN staff_account s ON s.id=e.actor_staff_account_id WHERE ($1::text IS NULL OR e.action=$1) ORDER BY e.created_at DESC,e.id DESC LIMIT 200`, [action ?? null]);
  return result.rows.map((event) => ({ action:event.action, entityType:event.entity_type, entityId:event.entity_id, reason:event.reason, before:redact(event.before_data), after:redact(event.after_data), createdAt:event.created_at.toISOString(), actor:event.actor_email ? { email:event.actor_email } : null }));
}
