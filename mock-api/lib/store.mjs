export function createStore() {
  const byKey = new Map();
  const byEstimateId = new Map();
  let seq = 0;

  return {
    getByIdempotencyKey(key) {
      return byKey.get(key) ?? null;
    },
    save(idempotencyKey, record, fingerprint) {
      byKey.set(idempotencyKey, { record, fingerprint });
      if (record?.estimateId) {
        byEstimateId.set(record.estimateId, record);
      }
      return record;
    },
    nextId() {
      seq += 1;
      return `est_${String(seq).padStart(6, "0")}`;
    },
    getAuditRecord(estimateId) {
      const record = byEstimateId.get(estimateId);
      if (!record || !record._contact) return null;
      return {
        estimateId: record.estimateId,
        receivedAt: record._contact.receivedAt,
        purpose: record._contact.purpose,
        consentVersion: record._contact.consentVersion,
        hasPhone: Boolean(record._contact.phone),
      };
    },
  };
}
