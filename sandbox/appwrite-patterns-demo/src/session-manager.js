export class TabSessionManager {
  constructor({ ttlMs = 12_000, now = () => Date.now() } = {}) {
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
      throw new TypeError("ttlMs must be a positive number");
    }
    this.ttlMs = ttlMs;
    this.now = now;
    this.sessions = new Map();
    this.sequence = 0;
    this.ownerSessionId = null;
  }

  open(sessionId) {
    if (!sessionId) throw new TypeError("sessionId is required");
    const timestamp = this.now();
    this.sessions.set(sessionId, {
      sessionId,
      createdAt: timestamp,
      lastSeen: timestamp,
      expiresAt: timestamp + this.ttlMs
    });
    this.#electOwner();
    return this.status();
  }

  heartbeat(sessionId) {
    this.#removeExpired();
    const session = this.sessions.get(sessionId);
    if (!session) return this.status();
    const timestamp = this.now();
    session.lastSeen = timestamp;
    session.expiresAt = timestamp + this.ttlMs;
    this.#electOwner();
    return this.status();
  }

  release(sessionId) {
    this.sessions.delete(sessionId);
    if (this.ownerSessionId === sessionId) this.ownerSessionId = null;
    this.#electOwner();
    return this.status();
  }

  status() {
    this.#removeExpired();
    this.#electOwner();
    return {
      activeCount: this.sessions.size,
      ownerSessionId: this.ownerSessionId,
      sequence: this.sequence,
      activeSessionIds: [...this.sessions.keys()].sort()
    };
  }

  #removeExpired() {
    const timestamp = this.now();
    for (const [id, session] of this.sessions) {
      if (session.expiresAt <= timestamp) this.sessions.delete(id);
    }
    if (this.ownerSessionId && !this.sessions.has(this.ownerSessionId)) {
      this.ownerSessionId = null;
    }
  }

  #electOwner() {
    this.#removeExpired();
    if (this.ownerSessionId && this.sessions.has(this.ownerSessionId)) return;
    const next = [...this.sessions.values()]
      .sort((a, b) => a.createdAt - b.createdAt || a.sessionId.localeCompare(b.sessionId))[0];
    this.ownerSessionId = next?.sessionId ?? null;
    if (this.ownerSessionId) this.sequence += 1;
  }
}
