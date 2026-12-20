export function purgeExpiredRecords(records, {
  retentionMs,
  now = Date.now(),
  timestampField = "createdAt"
} = {}) {
  if (!Array.isArray(records)) throw new TypeError("records must be an array");
  if (!Number.isFinite(retentionMs) || retentionMs < 0) {
    throw new TypeError("retentionMs must be a non-negative number");
  }

  const cutoff = now - retentionMs;
  const kept = [];
  const deleted = [];

  for (const record of records) {
    const timestamp = Date.parse(record?.[timestampField]);
    if (!Number.isFinite(timestamp)) {
      kept.push(record);
    } else if (timestamp < cutoff) {
      deleted.push(record);
    } else {
      kept.push(record);
    }
  }

  return { kept, deleted, cutoff: new Date(cutoff).toISOString() };
}
