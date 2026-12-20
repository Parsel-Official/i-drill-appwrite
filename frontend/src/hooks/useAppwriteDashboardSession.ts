import { useEffect } from 'react'
import { appwriteEnabled, ensureAppwriteSession, getAppwriteRuntime } from '@/services/appwrite/client'
import { generateSimulatedSensorData } from '@/services/appwrite/simulation'

interface PresenceRecord {
  $id?: string
  presenceId?: string
  userId?: string
  status?: string
  metadata?: Record<string, unknown>
  $createdAt?: string
  createdAt?: string
}

const APP_ID = 'i-drill'
const DASHBOARD_SCOPE = 'dashboard'
const SIMULATION_INTERVAL_MS = 2000

function getPresenceId(presence: PresenceRecord): string {
  return String(presence.$id ?? presence.presenceId ?? '')
}

function isDashboardPresence(presence: PresenceRecord): boolean {
  return (
    presence.status === 'online' &&
    presence.metadata?.app === APP_ID &&
    presence.metadata?.scope === DASHBOARD_SCOPE
  )
}

function getPresenceStartTime(presence: PresenceRecord): number {
  // Prefer Appwrite's server timestamp so clients with skewed local clocks
  // still elect the same leader.
  const createdAt = presence.$createdAt ?? presence.createdAt
  const serverTime = createdAt ? Date.parse(createdAt) : Number.NaN
  if (Number.isFinite(serverTime)) return serverTime

  const metadataTime = Number(presence.metadata?.startedAt)
  return Number.isFinite(metadataTime) && metadataTime > 0 ? metadataTime : Number.MAX_SAFE_INTEGER
}

/**
 * Keeps one presence per open dashboard tab and elects one active tab as
 * the simulator. Appwrite removes the presence automatically when its
 * Realtime connection closes, so the final viewer naturally stops the stream.
 */
export function useAppwriteDashboardSession(rigId = 'RIG_01'): void {
  useEffect(() => {
    if (!appwriteEnabled) return

    const services = getAppwriteRuntime()
    if (!services) return

    let disposed = false
    let unsubscribePresences: { unsubscribe: () => Promise<void> } | undefined
    let producerTimer: number | undefined
    let reconcileTimer: number | undefined
    let startupTimer: number | undefined
    let sequence = 0
    const presenceId = services.sdk.ID.unique()
    const presencesById = new Map<string, PresenceRecord>()

    const stopProducer = () => {
      if (producerTimer !== undefined) {
        window.clearInterval(producerTimer)
        producerTimer = undefined
      }
    }

    const publishSample = async () => {
      if (disposed) return

      const payload = generateSimulatedSensorData()
      sequence += 1

      try {
        await services.tablesDB.createRow({
          databaseId: services.databaseId,
          tableId: services.telemetryTableId,
          rowId: services.sdk.ID.unique(),
          data: {
            rig_id: rigId,
            timestamp: payload.timestamp,
            sequence,
            payload,
          },
          permissions: [
            services.sdk.Permission.read(services.sdk.Role.users()),
          ],
        })
      } catch (error) {
        console.error('[i-Drill] Appwrite telemetry write failed:', error)
      }
    }

    const reconcileLeadership = () => {
      if (disposed) return

      const activePresences = Array.from(presencesById.entries())
        .filter(([, presence]) => isDashboardPresence(presence))
        .sort(([, left], [, right]) => {
          const timeDifference = getPresenceStartTime(left) - getPresenceStartTime(right)
          if (timeDifference !== 0) return timeDifference
          return getPresenceId(left).localeCompare(getPresenceId(right))
        })

      const electedLeaderId = activePresences[0]?.[0]
      const isLeader = electedLeaderId === presenceId

      if (isLeader && producerTimer === undefined) {
        void publishSample()
        producerTimer = window.setInterval(() => {
          void publishSample()
        }, SIMULATION_INTERVAL_MS)
      } else if (!isLeader) {
        stopProducer()
      }
    }

    const scheduleReconcile = () => {
      if (reconcileTimer !== undefined) window.clearTimeout(reconcileTimer)
      reconcileTimer = window.setTimeout(reconcileLeadership, 150)
    }

    const onPresenceEvent = (event: any) => {
      const presence = event?.payload as PresenceRecord | undefined
      if (!presence) return

      const id = getPresenceId(presence)
      if (!id) return

      const eventNames = Array.isArray(event.events) ? event.events as string[] : []
      const isDelete = eventNames.some((name) => name.endsWith('.delete'))

      if (isDelete) {
        presencesById.delete(id)
      } else if (isDashboardPresence(presence)) {
        presencesById.set(id, presence)
      } else {
        presencesById.delete(id)
      }

      scheduleReconcile()
    }

    const initialize = async () => {
      try {
        await ensureAppwriteSession()
        if (disposed) return

        unsubscribePresences = await services.realtime.subscribe('presences', onPresenceEvent)

        await services.realtime.upsertPresence({
          presenceId,
          status: 'online',
          metadata: {
            app: APP_ID,
            scope: DASHBOARD_SCOPE,
            rigId,
            startedAt: Date.now(),
          },
          permissions: [
            services.sdk.Permission.read(services.sdk.Role.users()),
          ],
        })

        const snapshot = await services.presences.list({})
        if (disposed) return

        presencesById.clear()
        for (const presence of (snapshot.presences ?? []) as PresenceRecord[]) {
          const id = getPresenceId(presence)
          if (id && isDashboardPresence(presence)) {
            presencesById.set(id, presence)
          }
        }

        // Include this tab even if the initial list response races its upsert event.
        presencesById.set(presenceId, {
          presenceId,
          status: 'online',
          metadata: {
            app: APP_ID,
            scope: DASHBOARD_SCOPE,
            rigId,
            startedAt: Date.now(),
          },
        })

        // Allow simultaneous first visitors to see each other's presence before
        // starting the producer; later events trigger another election.
        startupTimer = window.setTimeout(reconcileLeadership, 1200)
      } catch (error) {
        console.error('[i-Drill] Appwrite dashboard presence initialization failed:', error)
      }
    }

    void initialize()

    return () => {
      disposed = true
      stopProducer()
      if (reconcileTimer !== undefined) window.clearTimeout(reconcileTimer)
      if (startupTimer !== undefined) window.clearTimeout(startupTimer)
      if (unsubscribePresences) void unsubscribePresences.unsubscribe().catch((error) => {
        console.warn('[i-Drill] Could not unsubscribe from presence events:', error)
      })
      // Closing the shared Realtime socket removes this tab's connection-bound presence.
      void services.realtime.disconnect()
    }
  }, [rigId])
}
