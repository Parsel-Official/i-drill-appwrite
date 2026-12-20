# i-Drill telemetry API

This Appwrite Function is the only telemetry producer for the Appwrite dashboard.

## Runtime

- Node.js 24
- Entrypoint: `src/main.js`
- Package: `node-appwrite`
- Function ID: `i-drill-telemetry-api`
- VCS branch: `appwrite`

## Request body

```json
{
  "action": "heartbeat",
  "rigId": "RIG_01",
  "presenceId": "presence-id-from-this-tab"
}
```

Use `action: "release"` after deleting a tab's presence during normal teardown.

The Function validates the Appwrite user ID from the execution context and checks that the supplied presence belongs to that user, is online, and identifies the same dashboard and rig. The client never supplies sensor values.

## Lease and write consistency

A deterministic row ID derived from the rig ID identifies the single lease row for that rig. The Function creates a TablesDB transaction before reading the lease. It stages the lease acquisition/renewal and telemetry insert in that transaction, then commits both together. Appwrite transaction conflict detection rejects a commit if another transaction changed the lease row after this transaction began.

The lease expires 12 seconds after its last heartbeat. Active tabs call the Function every 2 seconds. A lease whose owner presence is no longer active can be taken over immediately. The telemetry sequence is stored in the lease row and increments in the same transaction as each telemetry insert.

When the last active dashboard presence disappears, the Function deletes the lease row. If a tab is closed abruptly and cannot send its release request, the Realtime-bound presence disappears and the lease becomes eligible for takeover/cleanup; no browser producer remains running.

## Required Function scopes

- `presences.read`
- `tables.read`
- `rows.read`
- `rows.write`

## Required environment variables

- `APPWRITE_DATABASE_ID=i-drill`
- `APPWRITE_TELEMETRY_TABLE_ID=sensor_telemetry`
- `APPWRITE_LEASE_TABLE_ID=sensor_leases`

Appwrite injects the Function API endpoint, project ID, and scoped API key at runtime.
