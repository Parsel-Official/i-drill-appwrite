import { useEffect } from 'react'
import { appwriteEnabled, ensureAppwriteSession, getAppwriteRuntime } from '@/services/appwrite/client'

const APP_ID = 'i-drill'
const DASHBOARD_SCOPE = 'dashboard'
const HEARTBEAT_INTERVAL_MS = 2_000

/**
 * Registers one presence per dashboard tab. Tabs only request a server tick;
 * the Appwrite Function owns the lease, generates sensor data and writes rows.
 */
export function useAppwriteDashboardSession(rigId = 'RIG_01'): void {
  useEffect(() => {
    if (!appwriteEnabled) return

    const services = getAppwriteRuntime()
    if (!services) return

    let disposed = false
    let presenceCreated = false
    let heartbeatTimer: number | undefined
    let heartbeatInFlight = false
    const presenceId = services.sdk.ID.unique()
    const functionId = import.meta.env.VITE_APPWRITE_FUNCTION_ID?.trim()

    const invoke = async (action: 'heartbeat' | 'release') => {
      if (!functionId) throw new Error('VITE_APPWRITE_FUNCTION_ID is not configured.')
      await services.functions.createExecution({
        functionId,
        body: JSON.stringify({ action, rigId, presenceId }),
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
        console.error('[i-Drill] Appwrite telemetry heartbeat failed:', error)
      } finally {
        heartbeatInFlight = false
      }
    }

    const initialize = async () => {
      try {
        await ensureAppwriteSession()
        if (disposed) return

        await services.realtime.upsertPresence({
          presenceId,
          status: 'online',
          metadata: {
            app: APP_ID,
            scope: DASHBOARD_SCOPE,
            rigId,
          },
          permissions: [
            services.sdk.Permission.read(services.sdk.Role.users()),
          ],
        })
        presenceCreated = true

        if (disposed) {
          await services.presences.delete({ presenceId })
          presenceCreated = false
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
        if (presenceCreated) {
          void (async () => {
            try {
              await services.presences.delete({ presenceId })
              await invoke('release')
            } catch (cleanupError) {
              console.warn('[i-Drill] Could not release failed dashboard presence:', cleanupError)
            }
          })()
        }
      }
    }

    void initialize()

    return () => {
      disposed = true
      if (heartbeatTimer !== undefined) window.clearInterval(heartbeatTimer)

      if (presenceCreated) {
        // Delete the presence first so the Function sees the latest viewer set.
        // If the browser is terminated before this completes, the lease TTL is
        // the fallback and prevents an abandoned producer from continuing.
        void (async () => {
          try {
            await services.presences.delete({ presenceId })
            await invoke('release')
          } catch (error) {
            console.warn('[i-Drill] Dashboard session release deferred to lease expiry:', error)
          }
        })()
      }
    }
  }, [rigId])
}
