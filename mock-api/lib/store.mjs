export function createStore() {
  const byKey = new Map();
  let seq = 0;

  return {
    getByIdempotencyKey(key) {
      return byKey.get(key) ?? null;
    },
    save(idempotencyKey, record) {
      byKey.set(idempotencyKey, record);
      return record;
    },
    nextId() {
      seq += 1;
      return `est_${String(seq).padStart(6, "0")}`;
    },
  };
}
