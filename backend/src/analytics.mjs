function invalid() { const error = new Error('invalid analytics period'); error.code = 'validation_error'; return error; }
export async function getAnalytics(client, { from, to }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from ?? '') || !/^\d{4}-\d{2}-\d{2}$/.test(to ?? '') || from > to) throw invalid();
  const intakes = await client.query("SELECT count(*)::int AS count FROM intake WHERE is_demo=false AND created_at >= $1::date AND created_at < ($2::date + interval '1 day')", [from, to]);
  const bookings = await client.query(`SELECT count(*)::int AS bookings, count(*) FILTER (WHERE b.status='completed')::int AS completed, count(*) FILTER (WHERE b.status='cancelled')::int AS cancelled, COALESCE(sum(e.amount_krw) FILTER (WHERE b.status <> 'cancelled' AND e.status='accepted'),0)::int AS confirmed_amount FROM booking b JOIN estimate e ON e.id=b.estimate_id JOIN intake i ON i.id=e.intake_id WHERE i.is_demo=false AND b.starts_at >= $1::date AND b.starts_at < ($2::date + interval '1 day')`, [from, to]);
  const byMoveType = await client.query("SELECT move_type,count(*)::int AS intakes FROM intake WHERE is_demo=false AND created_at >= $1::date AND created_at < ($2::date + interval '1 day') GROUP BY move_type ORDER BY move_type", [from, to]);
  return { intakes: intakes.rows[0].count, bookings: bookings.rows[0].bookings, completed: bookings.rows[0].completed, cancelled: bookings.rows[0].cancelled, confirmedEstimateAmountKrw: bookings.rows[0].confirmed_amount, byMoveType: byMoveType.rows.map((row) => ({ moveType: row.move_type, intakes: row.intakes })) };
}

export function analyticsCsv(analytics) {
  const lines = ['항목,값', `접수,${analytics.intakes}`, `예약,${analytics.bookings}`, `완료,${analytics.completed}`, `취소,${analytics.cancelled}`, `확정견적액,${analytics.confirmedEstimateAmountKrw}`, ...analytics.byMoveType.map((row) => `서비스:${row.moveType},${row.intakes}`)];
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
