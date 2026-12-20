# i-Drill Appwrite telemetry and domain API

This Node.js 24 Appwrite Function is the server-side entry point for the simulated dashboard telemetry lifecycle and user-scoped domain APIs.

## Runtime
- Entrypoint: `src/main.js`
- Domain module: `src/domain.js`
- Function ID: `i-drill-telemetry-api`
- VCS branch: `appwrite`

## Per-tab session lifecycle

Each browser tab creates one private row in `i-drill.dashboard_sessions` with its own `session_id`. The row is scoped to the authenticated Appwrite user and can only be read/updated/deleted by that user from the browser. The Function uses its scoped server key to list active sessions across users.

Heartbeat request:
```json
{
  "action": "heartbeat",
  "rigId": "RIG_01",
  "sessionId": "unique-session-id"
}
```

Graceful teardown:
1. The browser deletes its own session row.
2. The browser sends `action: "release"`.
3. If other sessions remain, the lease is marked expired but its sequence is preserved for the next producer.
4. If no sessions remain, the lease row is deleted.
5. If the browser exits abruptly, the session row expires after 12 seconds and is removed during the next lifecycle request.

Read-only lifecycle status:
```json
{ "action": "status", "rigId": "RIG_01" }
```

Only this Function generates simulated sensor values and writes telemetry. Browser tabs never submit sensor measurements.

## Lease and write consistency
- One deterministic lease row exists per rig.
- Lease ownership, sequence updates, and telemetry inserts are staged in a TablesDB transaction.
- Lease TTL: 12 seconds.
- Browser heartbeat interval: 2 seconds.
- A stale or released owner can be replaced by another active session.
- The telemetry sequence is preserved during graceful handover.

## Domain API operations

All domain rows are scoped to the current Appwrite user. Domain tables have row security enabled and no browser table permissions; access is routed through this Function.

- Maintenance: `maintenance.alerts.list/create`, `maintenance.schedules.list/create/update/delete`
- Prediction history: `predictions.history.list`
- Prediction: `predictions.rul` returns `model_not_deployed` until a validated RUL artifact exists; no fabricated ML result is returned.
- Reporting: `reporting.performance`, `reporting.trends`, `reporting.safety`
- Cost reports: `reporting.cost` returns `cost_inputs_not_configured` until approved cost inputs exist.
- MLOps metadata: `mlops.models.list/register/promote`, `mlops.runs.list`
- Training request: currently recorded as blocked until a dedicated training runtime is provisioned. It does not claim a training run succeeded.

## Required Function scopes
- `tables.read`
- `rows.read`
- `rows.write`
- `presences.read` (legacy scope; no longer used by the current session-row implementation)

## Required environment variables
- `APPWRITE_DATABASE_ID=i-drill`
- `APPWRITE_TELEMETRY_TABLE_ID=sensor_telemetry`
- `APPWRITE_LEASE_TABLE_ID=sensor_leases`
- `APPWRITE_DASHBOARD_SESSIONS_TABLE_ID=dashboard_sessions`
- `APPWRITE_MAINTENANCE_ALERTS_TABLE_ID=maintenance_alerts`
- `APPWRITE_MAINTENANCE_SCHEDULES_TABLE_ID=maintenance_schedules`
- `APPWRITE_PREDICTION_HISTORY_TABLE_ID=prediction_history`
- `APPWRITE_REPORT_SNAPSHOTS_TABLE_ID=report_snapshots`
- `APPWRITE_MODEL_REGISTRY_TABLE_ID=model_registry`
- `APPWRITE_MODEL_RUNS_TABLE_ID=model_runs`

Appwrite injects the Function API endpoint, project ID, user ID, and scoped execution API key at runtime.
