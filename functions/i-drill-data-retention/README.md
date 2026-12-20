# i-Drill telemetry retention Function

- Runtime: Node.js 24
- Schedule: every 60 minutes (Appwrite interval)
- Retention period: 7 days by default; configurable from 1 to 365 days with `TELEMETRY_RETENTION_DAYS`
- Target: `i-drill.sensor_telemetry`

The scheduled Function deletes telemetry rows whose `timestamp` is older than the configured retention window. It uses the Appwrite Function execution key; no permanent API key is stored in source or browser variables.

## Operational policy
1. Raw simulated telemetry is retained for 7 days.
2. Cleanup runs hourly.
3. The cutoff is calculated in UTC at execution time.
4. Matched/deleted row counts are written to Function logs.
5. Lease and dashboard session rows are managed by the telemetry lifecycle Function, not this retention job.
6. Maintenance records, reports, prediction history, and model metadata are not deleted by this policy.
7. The retention window must be reviewed against customer contracts and applicable requirements before production use.

## Environment
- `APPWRITE_DATABASE_ID=i-drill`
- `APPWRITE_TELEMETRY_TABLE_ID=sensor_telemetry`
- `TELEMETRY_RETENTION_DAYS=7`
