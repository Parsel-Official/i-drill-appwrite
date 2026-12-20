# i-Drill Appwrite deployment

This branch is being adapted so the dashboard and its application services run on Appwrite only.

## Current implementation slice

- Appwrite Sites hosts the React/Vite dashboard.
- Appwrite anonymous sessions let a visitor establish a client session when no Appwrite login exists yet.
- Appwrite Presences tracks each open dashboard tab. A presence is bound to the Realtime connection and is removed by Appwrite when that connection closes.
- One active dashboard tab is elected as the simulator leader. Only that tab writes simulated telemetry.
- Every viewer subscribes to the same Appwrite TablesDB row stream through Appwrite Realtime.
- When the last viewer closes the dashboard, no browser remains to produce telemetry, so the simulation stops.

The current local FastAPI/WebSocket path remains available when Appwrite environment variables are absent. Other backend-dependent pages and services still require migration before the whole product can be considered Appwrite-only.

## Required Appwrite project configuration

Create a Web platform in Appwrite for both local testing and the final Appwrite Site hostname. Enable anonymous sessions in Auth settings.

Create a TablesDB database and a table with these IDs (or use different IDs in the environment variables):

- Database ID: i-drill
- Table ID: sensor_telemetry

Create these columns in sensor_telemetry:

| Column | Type | Required |
|---|---|---|
| rig_id | Varchar | Yes |
| timestamp | Datetime | Yes |
| sequence | Integer | Yes |
| payload | Text | Yes |

Enable row-level security. At table level, grant Role.users() permission to create rows and read rows. The `payload` text column stores the sensor object as `JSON.stringify(payload)` because TablesDB columns use typed scalar fields rather than an arbitrary JSON column. The frontend parses this text back into an object before updating the charts. The application writes row-level read permission for Role.users() so all signed-in and anonymous Appwrite users can receive the telemetry events.

No API key belongs in the browser or in Vite environment variables.

## Frontend environment variables

Set these for local development in frontend/.env.local, and set the same variables in Appwrite Sites build/runtime environment settings:

    VITE_APPWRITE_ENDPOINT=https://<REGION>.cloud.appwrite.io/v1
    VITE_APPWRITE_PROJECT_ID=<APPWRITE_PROJECT_ID>
    VITE_APPWRITE_DATABASE_ID=i-drill
    VITE_APPWRITE_TELEMETRY_TABLE_ID=sensor_telemetry

The pinned Appwrite Web SDK is loaded from jsDelivr in frontend/index.html until the dependency lockfile can be updated in a network-enabled build environment.

## Sites build settings

- Framework: Vite
- Root directory: frontend
- Build command: npm run build
- Output directory: dist

The Appwrite Cloud region endpoint and project hostname must be registered as a Web platform. If the project uses a self-hosted or custom Appwrite endpoint, add that hostname to the CSP connect-src directive in frontend/index.html.

## Realtime lifecycle and server-owned telemetry

Each open dashboard tab creates its own Appwrite Presence with `app=i-drill`, `scope=dashboard`, and its `rigId`. The browser does not generate or write sensor samples.

Every active tab calls the `i-drill-telemetry-api` Function on a short heartbeat. The Function:
- validates the caller's Appwrite user ID against the supplied live presence;
- lists active dashboard presences for the requested rig;
- uses one deterministic lease row ID per rig in the private `sensor_leases` table;
- acquires or renews a 12-second lease and writes the next simulated sample in the same TablesDB transaction;
- relies on TablesDB transaction conflict detection to reject concurrent attempts that changed the same lease row;
- lets another active tab take over when the previous owner's presence disappears or its lease expires;
- deletes the lease when the last viewer leaves and sends a release request.

The frontend sends heartbeat requests every 2 seconds. Only the Function holding the current lease writes telemetry. Every telemetry insert is committed atomically with the lease renewal, so a failed or conflicting transaction cannot publish a sample. The telemetry table grants users read permission only; browser-side create permission has been removed. The lease table grants no client permissions.

The lease table schema is:
- `rig_id` (varchar 64)
- `owner_presence_id` (varchar 36)
- `owner_user_id` (varchar 36)
- `lease_token` (varchar 64)
- `expires_at` (datetime)
- `last_heartbeat` (datetime)
- `sequence` (integer)

The Function is connected to the GitHub `appwrite` branch at `functions/i-drill-telemetry-api`. Its required environment variables are `APPWRITE_DATABASE_ID`, `APPWRITE_TELEMETRY_TABLE_ID`, and `APPWRITE_LEASE_TABLE_ID`; Appwrite supplies the Function endpoint, project ID, and scoped execution API key. The frontend requires `VITE_APPWRITE_FUNCTION_ID=i-drill-telemetry-api`.

If a browser closes without running cleanup, its Realtime-bound presence is removed by Appwrite; the lease expires after at most 12 seconds and the next active tab can acquire it. A clean tab close deletes its own presence and asks the Function to release the lease immediately.

## Known migration work still required

The existing product has a larger FastAPI surface, including authentication/RBAC, historical telemetry, DVR validation, alarms, maintenance, predictions, RL control, reporting, integrations, and MLOps. These are not silently replaced by the live telemetry slice. They must be ported to Appwrite Functions, TablesDB, Storage, and browser-side modules where appropriate, then tested feature by feature before Main is touched.
