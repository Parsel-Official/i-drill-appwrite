type AppwriteSdk = {
  Client: new () => any
  Account: new (client: any) => any
  Realtime: new (client: any) => any
  Presences: new (client: any) => any
  TablesDB: new (client: any) => any
  Functions: new (client: any) => any
  ID: { unique: () => string }
  Permission: {
    read: (role: string) => string
    update: (role: string) => string
    delete: (role: string) => string
  }
  Role: { users: () => string; user: (userId: string) => string }
}

declare global {
  interface Window {
    Appwrite?: AppwriteSdk
  }
}

const endpoint = import.meta.env.VITE_APPWRITE_ENDPOINT?.trim()
const projectId = import.meta.env.VITE_APPWRITE_PROJECT_ID?.trim()
const databaseId = import.meta.env.VITE_APPWRITE_DATABASE_ID?.trim()
const telemetryTableId = import.meta.env.VITE_APPWRITE_TELEMETRY_TABLE_ID?.trim()
const dashboardSessionsTableId = import.meta.env.VITE_APPWRITE_DASHBOARD_SESSIONS_TABLE_ID?.trim() || 'dashboard_sessions'

export const appwriteEnabled = Boolean(endpoint && projectId && databaseId && telemetryTableId)

export interface AppwriteRuntime {
  sdk: AppwriteSdk
  client: any
  account: any
  realtime: any
  presences: any
  tablesDB: any
  functions: any
  databaseId: string
  telemetryTableId: string
  dashboardSessionsTableId: string
}

let runtime: AppwriteRuntime | null = null
let sessionPromise: Promise<any> | null = null

export function getAppwriteRuntime(): AppwriteRuntime | null {
  if (!appwriteEnabled || typeof window === 'undefined' || !window.Appwrite) {
    return null
  }

  if (!runtime) {
    const sdk = window.Appwrite
    const client = new sdk.Client()
      .setEndpoint(endpoint as string)
      .setProject(projectId as string)

    runtime = {
      sdk,
      client,
      account: new sdk.Account(client),
      realtime: new sdk.Realtime(client),
      presences: new sdk.Presences(client),
      tablesDB: new sdk.TablesDB(client),
      functions: new sdk.Functions(client),
      databaseId: databaseId as string,
      telemetryTableId: telemetryTableId as string,
      dashboardSessionsTableId,
    }
  }

  return runtime
}

/**
 * Appwrite Realtime must be authenticated before subscriptions are created.
 * Existing Appwrite users keep their session; first-time dashboard visitors
 * receive an anonymous Appwrite session.
 */
export async function ensureAppwriteSession(): Promise<any> {
  const services = getAppwriteRuntime()
  if (!services) {
    throw new Error('Appwrite is not configured. Set the VITE_APPWRITE_* environment variables.')
  }

  if (!sessionPromise) {
    sessionPromise = (async () => {
      try {
        return await services.account.get()
      } catch (error) {
        const status = (error as { code?: number })?.code
        if (status !== 401) throw error
        await services.account.createAnonymousSession()
        return services.account.get()
      }
    })().catch((error) => {
      sessionPromise = null
      throw error
    })
  }

  return sessionPromise
}
