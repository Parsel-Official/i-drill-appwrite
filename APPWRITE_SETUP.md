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

## Realtime lifecycle

The current implementation uses one presence record per open product tab, rather than one record per account. Multiple tabs from the same account are therefore counted as multiple active dashboard sessions. Closing or losing the tab's Realtime connection removes its connection-bound presence; the final active tab stops producing simulated telemetry.

Leader election is deterministic and independent of browser clocks: the lexicographically smallest active dashboard presence ID wins. Presence events received while the initial presence snapshot is loading are buffered and replayed after the snapshot, then a short startup grace period allows simultaneous visitors to converge on the same leader. When the layout unmounts, the tab deletes only its own presence and unsubscribes from the presence channel; it does not disconnect the shared Realtime client used by telemetry subscriptions.

## Known migration work still required

The existing product has a larger FastAPI surface, including authentication/RBAC, historical telemetry, DVR validation, alarms, maintenance, predictions, RL control, reporting, integrations, and MLOps. These are not silently replaced by the live telemetry slice. They must be ported to Appwrite Functions, TablesDB, Storage, and browser-side modules where appropriate, then tested feature by feature before Main is touched.
