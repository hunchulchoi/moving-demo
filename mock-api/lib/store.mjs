export function createStore() {
  const byKey = new Map();
  const byEstimateId = new Map();
  const photos = new Map();
  let seq = 0;
  let photoSeq = 0;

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
    savePhoto({ contentType, size, buffer }) {
      photoSeq += 1;
      const photoId = `photo_${String(photoSeq).padStart(6, "0")}`;
      photos.set(photoId, { photoId, contentType, size, buffer, linkedTo: null });
      return photos.get(photoId);
    },
    getPhoto(photoId) {
      return photos.get(photoId) ?? null;
    },
    deletePhoto(photoId) {
      return photos.delete(photoId);
    },
    linkPhotos(photoIds, estimateId) {
      return (photoIds || [])
        .map((id) => photos.get(id))
        .filter(Boolean)
        .map((photo) => {
          photo.linkedTo = estimateId;
          return photo.photoId;
        });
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
