# i-Drill telemetry retention Function

- Function ID: `i-drill-data-retention`
- Runtime: Node.js 24
- Schedule: every 60 minutes (Appwrite interval)
- Retention: 7 days by default; configurable from 1 to 365 days with `TELEMETRY_RETENTION_DAYS`
- Target: `i-drill.sensor_telemetry`

The scheduled Function deletes telemetry rows whose `timestamp` is older than the configured retention window. It uses the Appwrite execution API key injected for the Function run; no permanent API key is stored in source or browser variables.

## Operational policy

1. Raw simulated telemetry is retained for 7 days.
2. The cleanup runs hourly.
3. The cutoff is UTC and is calculated at execution time.
4. The Function reports matched/deleted row counts in execution logs.
5. Lease rows are not retention data and are managed by the telemetry lifecycle Function.
6. Prediction results, maintenance records, reports, model metadata and audit evidence are not deleted by this policy.
7. Before production use with contractual or regulatory records, the retention period must be approved against customer and legal requirements.

The current telemetry table has a composite `(rig_id, timestamp)` index. If retention volume grows significantly, add a dedicated timestamp index or partition/archive strategy after measuring query performance.
