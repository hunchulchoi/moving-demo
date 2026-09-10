const demoPhone = "00000000000";

export async function seedDemoData(client) {
  await client.query("BEGIN");
  try {
    const existing = await client.query(
      "SELECT id FROM customer WHERE phone = $1 AND is_demo = true FOR UPDATE",
      [demoPhone],
    );
    if (existing.rowCount === 0) {
      const { rows: [customer] } = await client.query(
        "INSERT INTO customer (full_name, phone, is_demo) VALUES ($1, $2, true) RETURNING id",
        ["데모 고객", demoPhone],
      );
      await client.query(
        `INSERT INTO intake (
          customer_id, status, origin_summary, destination_summary, requested_date, is_demo
        ) VALUES ($1, 'received', $2, $3, $4, true)`,
        [customer.id, "데모 출발지", "데모 도착지", "2026-01-01"],
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

export async function countOperationalIntakes(client) {
  const { rows: [result] } = await client.query(
    "SELECT count(*)::integer AS count FROM intake WHERE is_demo = false",
  );
  return result.count;
}
