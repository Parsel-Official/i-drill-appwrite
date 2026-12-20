import test from "node:test";
import assert from "node:assert/strict";
import { purgeExpiredRecords } from "../src/retention.js";

test("purges records older than the retention window and preserves newer records", () => {
  const now = Date.parse("2026-12-20T12:00:00.000Z");
  const records = [
    { id: "old", createdAt: "2026-12-20T11:00:00.000Z" },
    { id: "boundary", createdAt: "2026-12-20T11:30:00.000Z" },
    { id: "new", createdAt: "2026-12-20T11:45:00.000Z" },
    { id: "invalid", createdAt: "not-a-date" }
  ];

  const result = purgeExpiredRecords(records, { retentionMs: 30 * 60_000, now });

  assert.deepEqual(result.deleted.map((record) => record.id), ["old"]);
  assert.deepEqual(result.kept.map((record) => record.id), ["boundary", "new", "invalid"]);
});

test("rejects invalid retention configuration", () => {
  assert.throws(() => purgeExpiredRecords([], { retentionMs: -1 }), /non-negative/);
});
