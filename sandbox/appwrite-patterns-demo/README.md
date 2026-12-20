# Appwrite Patterns Sandbox

A standalone, non-operational reference project for two generic backend patterns:
- per-browser-tab sessions with heartbeat, expiry, owner election, and handover;
- time-based retention and deterministic cleanup.

## Safety and scope

This folder is an isolated demo. It does not connect to Appwrite, drilling equipment,
industrial telemetry, production APIs, or any external service. All records are
in-memory fixtures created by the tests. It is not imported by the main application.

## Requirements

- Node.js 20+

## Run

```bash
cd sandbox/appwrite-patterns-demo
npm test
```

## Design notes

### Tab sessions

Each browser tab is represented by a unique session ID. A heartbeat refreshes its
expiry. Expired sessions are excluded from owner election. The oldest active
session becomes owner. When that session is released, the next active session
takes ownership without resetting the sequence counter.

### Retention

The cleanup function removes only records whose timestamp is strictly older
than the configured retention cutoff. The caller supplies the clock and retention
period, making behavior deterministic and testable.

### Adapting to Appwrite

The pure functions here can be wrapped by Appwrite Functions and TablesDB
operations in a separate, harmless demo application. This sandbox deliberately
contains no Appwrite SDK credentials, endpoints, or network calls.
