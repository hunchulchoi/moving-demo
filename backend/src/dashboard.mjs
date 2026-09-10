import { getAnalytics } from "./analytics.mjs";
import { listCalendarEvents } from "./calendar.mjs";

export async function getDashboard(client, { date, from, to }) {
  const today = await listCalendarEvents(client, { from: date, to: date });
  const analytics = await getAnalytics(client, { from, to });
  const pending = await client.query("SELECT count(*)::int AS count FROM intake WHERE is_demo=false AND status IN ('new','consulting','estimate_proposed','on_hold')");
  return { date, today: { events: today.events, unassignedBookings: today.unassignedBookings }, pendingIntakes: pending.rows[0].count, analytics };
}
