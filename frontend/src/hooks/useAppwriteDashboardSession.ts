import { useEffect } from 'react'
import { appwriteEnabled, ensureAppwriteSession, getAppwriteRuntime } from '@/services/appwrite/client'

const HEARTBEAT_INTERVAL_MS = 2_000
const SESSION_TTL_MS = 12_000

/**
 * Stores one private TablesDB session row per browser tab.
 * The Function renews the row and owns the single producer lease for each rig.
 */
export function useAppwriteDashboardSession(rigId = 'RIG_01'): void {
  useEffect(() => {
    if (!appwriteEnabled) return

    const services = getAppwriteRuntime()
    if (!services) return

    let disposed = false
    let sessionCreated = false
    let heartbeatTimer: number | undefined
    let heartbeatInFlight = false
    const sessionId = services.sdk.ID.unique()
    const functionId = import.meta.env.VITE_APPWRITE_FUNCTION_ID?.trim()

    const invoke = async (action: 'heartbeat' | 'release') => {
      if (!functionId) throw new Error('VITE_APPWRITE_FUNCTION_ID is not configured.')
      return services.functions.createExecution({
        functionId,
        body: JSON.stringify({ action, rigId, sessionId }),
        async: false,
        path: '/',
        method: 'POST',
      })
    }

    const heartbeat = async () => {
      if (disposed || heartbeatInFlight) return
      heartbeatInFlight = true
      try {
        await invoke('heartbeat')
      } catch (error) {
        console.error('[i-Drill] Appwrite dashboard heartbeat failed:', error)
      } finally {
        heartbeatInFlight = false
      }
    }

    const initialize = async () => {
      try {
        const user = await ensureAppwriteSession()
        if (disposed) return

        const userRole = services.sdk.Role.user(user.$id)
        await services.tablesDB.createRow({
          databaseId: services.databaseId,
          tableId: services.dashboardSessionsTableId,
          rowId: sessionId,
          data: {
            owner_user_id: user.$id,
            rig_id: rigId,
            session_id: sessionId,
            status: 'active',
            last_seen: new Date().toISOString(),
            expires_at: new Date(Date.now() + SESSION_TTL_MS).toISOString(),
          },
          permissions: [
            services.sdk.Permission.read(userRole),
            services.sdk.Permission.update(userRole),
            services.sdk.Permission.delete(userRole),
          ],
        })
        sessionCreated = true

        if (disposed) {
          await services.tablesDB.deleteRow({
            databaseId: services.databaseId,
            tableId: services.dashboardSessionsTableId,
            rowId: sessionId,
          })
          sessionCreated = false
          await invoke('release')
          return
        }

        await heartbeat()
        if (!disposed) {
          heartbeatTimer = window.setInterval(() => {
            void heartbeat()
          }, HEARTBEAT_INTERVAL_MS)
        }
      } catch (error) {
        console.error('[i-Drill] Appwrite dashboard session initialization failed:', error)
        if (sessionCreated) {
          void (async () => {
            try {
              await services.tablesDB.deleteRow({
                databaseId: services.databaseId,
                tableId: services.dashboardSessionsTableId,
                rowId: sessionId,
              })
              await invoke('release')
            } catch (cleanupError) {
              console.warn('[i-Drill] Could not remove dashboard session:', cleanupError)
            }
          })()
        }
      }
    }

    void initialize()

    return () => {
      disposed = true
      if (heartbeatTimer !== undefined) window.clearInterval(heartbeatTimer)

      if (sessionCreated) {
        void (async () => {
          try {
            await services.tablesDB.deleteRow({
              databaseId: services.databaseId,
              tableId: services.dashboardSessionsTableId,
              rowId: sessionId,
            })
            await invoke('release')
          } catch (error) {
            console.warn('[i-Drill] Dashboard session release deferred to session expiry:', error)
          }
        })()
      }
    }
  }, [rigId])
}
