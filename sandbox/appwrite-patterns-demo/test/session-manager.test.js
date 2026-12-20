import test from "node:test";
import assert from "node:assert/strict";
import { TabSessionManager } from "../src/session-manager.js";

test("two tabs receive independent sessions and the first owns the lease", () => {
  let now = 1_000;
  const manager = new TabSessionManager({ ttlMs: 100, now: () => now });

  manager.open("tab-a");
  now += 1;
  const state = manager.open("tab-b");

  assert.equal(state.activeCount, 2);
  assert.equal(state.ownerSessionId, "tab-a");
  assert.equal(state.sequence, 1);
});

test("owner release hands ownership to the remaining tab without losing sequence", () => {
  let now = 1_000;
  const manager = new TabSessionManager({ ttlMs: 100, now: () => now });

  manager.open("tab-a");
  now += 1;
  manager.open("tab-b");
  const afterRelease = manager.release("tab-a");

  assert.equal(afterRelease.activeCount, 1);
  assert.equal(afterRelease.ownerSessionId, "tab-b");
  assert.equal(afterRelease.sequence, 2);
});

test("expired tabs are removed before ownership is reported", () => {
  let now = 1_000;
  const manager = new TabSessionManager({ ttlMs: 50, now: () => now });

  manager.open("tab-a");
  now += 10;
  manager.open("tab-b");
  now += 41;

  const state = manager.status();
  assert.deepEqual(state.activeSessionIds, ["tab-b"]);
  assert.equal(state.ownerSessionId, "tab-b");
});

test("a late heartbeat cannot revive an expired tab", () => {
  let now = 1_000;
  const manager = new TabSessionManager({ ttlMs: 50, now: () => now });
  manager.open("tab-a");
  now += 51;
  const state = manager.heartbeat("tab-a");
  assert.equal(state.activeCount, 0);
  assert.equal(state.ownerSessionId, null);
});
