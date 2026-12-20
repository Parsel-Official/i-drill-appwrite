# Appwrite live browser smoke test

`appwrite-live.spec.ts` runs against the local Vite server started by Playwright, but connects to the real Appwrite Cloud project configured by the Appwrite branch CI workflow.

The test verifies:

1. The dashboard renders in Chromium.
2. The dashboard establishes an Appwrite anonymous session.
3. TablesDB can return telemetry rows from `sensor_telemetry`.
4. Appwrite Realtime delivers a newly created `RIG_01` telemetry row.

The test does not use production user credentials. It uses the project's anonymous-auth flow and removes its own Realtime subscription when complete.
