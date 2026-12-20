# i-Drill Domain API (Appwrite Function)

Node.js 24 Appwrite Function for user-scoped maintenance, reporting, prediction history, and MLOps metadata operations.

## Security
- Requires an authenticated Appwrite user execution context.
- Every domain record is scoped to `x-appwrite-user-id`; the caller cannot select or override `owner_user_id`.
- Domain tables have row security enabled and no browser table permissions. Access is through this Function only.
- Function API key scopes are limited to TablesDB read/write operations.

## Implemented operations
- `maintenance.alerts.list`, `maintenance.alerts.create`
- `maintenance.schedules.list`, `maintenance.schedules.create`, `maintenance.schedules.update`, `maintenance.schedules.delete`
- `predictions.history.list`
- `reporting.performance`, `reporting.trends`
- `mlops.models.list`, `mlops.models.register`, `mlops.models.promote`, `mlops.runs.list`

## Explicitly unavailable until evidence/runtime exists
- RUL inference returns `model_not_deployed`; it does not fake LSTM/Transformer output.
- Cost reports return `cost_inputs_not_configured`; no mock financial data is returned.
- Training requests are recorded as `blocked_no_runtime`; Appwrite Functions are request-oriented and no dedicated ML training runtime has been provisioned.
- Production model promotion requires an artifact ID and metrics containing `validation_passed: true`.

## Required environment variables
- `APPWRITE_DATABASE_ID=i-drill`
- `APPWRITE_TELEMETRY_TABLE_ID=sensor_telemetry`
- `APPWRITE_MAINTENANCE_ALERTS_TABLE_ID=maintenance_alerts`
- `APPWRITE_MAINTENANCE_SCHEDULES_TABLE_ID=maintenance_schedules`
- `APPWRITE_PREDICTION_HISTORY_TABLE_ID=prediction_history`
- `APPWRITE_REPORT_SNAPSHOTS_TABLE_ID=report_snapshots`
- `APPWRITE_MODEL_REGISTRY_TABLE_ID=model_registry`
- `APPWRITE_MODEL_RUNS_TABLE_ID=model_runs`
