import { useEffect } from 'react'
import { appwriteEnabled, ensureAppwriteSession, getAppwriteRuntime } from '@/services/appwrite/client'
import { electDashboardLeader, getPresenceId, isDashboardPresence, type DashboardPresence } from '@/services/appwrite/leadership'
import { generateSimulatedSensorData } from '@/services/appwrite/simulation'

const APP_ID = 'i-drill'
const DASHBOARD_SCOPE = 'dashboard'
const SIMULATION_INTERVAL_MS = 2000
const LEADER_STARTUP_GRACE_MS = 1200

/**
 * Keeps one Appwrite presence per open product tab and elects exactly one
 * visible tab as the telemetry producer. The shared Realtime connection is
 * intentionally not disconnected here because other hooks use it too.
 */
export function useAppwriteDashboardSession(rigId = 'RIG_01'): void {
  useEffect(() => {
    if (!appwriteEnabled) return

    const services = getAppwriteRuntime()
    if (!services) return

    let disposed = false
    let snapshotReady = false
    let presenceCreated = false
    let isLeader = false
    let isPublishing = false
    let unsubscribePresences: { unsubscribe: () => Promise<void> } | undefined
    let producerTimer: number | undefined
    let reconcileTimer: number | undefined
    let startupTimer: number | undefined
    let sequence = 0

    const presenceId = services.sdk.ID.unique()
    const presencesById = new Map<string, DashboardPresence>()
    const pendingPresenceEvents: any[] = []

    const stopProducer = () => {
      if (producerTimer !== undefined) {
        window.clearInterval(producerTimer)
        producerTimer = undefined
      }
    }

    const publishSample = async () => {
      if (disposed || !isLeader || isPublishing) return

      isPublishing = true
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
            payload: JSON.stringify(payload),
          },
          permissions: [
            services.sdk.Permission.read(services.sdk.Role.users()),
          ],
        })
      } catch (error) {
        console.error('[i-Drill] Appwrite telemetry write failed:', error)
      } finally {
        isPublishing = false
      }
    }

    const reconcileLeadership = () => {
      if (disposed || !snapshotReady) return

      const electedLeaderId = electDashboardLeader(presencesById.entries())
      const shouldLead = electedLeaderId === presenceId

      if (shouldLead && !isLeader) {
        isLeader = true
        void publishSample()
        producerTimer = window.setInterval(() => {
          void publishSample()
        }, SIMULATION_INTERVAL_MS)
      } else if (!shouldLead && isLeader) {
        isLeader = false
        stopProducer()
      }
    }

    const scheduleReconcile = () => {
      if (reconcileTimer !== undefined) window.clearTimeout(reconcileTimer)
      reconcileTimer = window.setTimeout(reconcileLeadership, 150)
    }

    const applyPresenceEvent = (event: any) => {
      const presence = event?.payload as DashboardPresence | undefined
      if (!presence) return

      const id = getPresenceId(presence)
      if (!id) return

      const eventNames = Array.isArray(event.events) ? event.events as string[] : []
      const isDelete = eventNames.some((name) => name.endsWith('.delete'))

      if (isDelete || !isDashboardPresence(presence, APP_ID, DASHBOARD_SCOPE)) {
        presencesById.delete(id)
      } else {
        presencesById.set(id, presence)
      }
    }

    const onPresenceEvent = (event: any) => {
      // Buffer events received during the initial list() snapshot. Replaying
      // them after the snapshot prevents a concurrent join/leave being lost.
      if (!snapshotReady) {
        pendingPresenceEvents.push(event)
        return
      }

      applyPresenceEvent(event)
      scheduleReconcile()
    }

    const initialize = async () => {
      try {
        await ensureAppwriteSession()
        if (disposed) return

        const presenceSubscription = await services.realtime.subscribe('presences', onPresenceEvent)
        unsubscribePresences = presenceSubscription
        if (disposed) {
          await presenceSubscription.unsubscribe()
          return
        }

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
          return
        }

        const snapshot = await services.presences.list({})
        if (disposed) {
          await services.presences.delete({ presenceId })
          return
        }

        presencesById.clear()
        for (const presence of (snapshot.presences ?? []) as DashboardPresence[]) {
          const id = getPresenceId(presence)
          if (id && isDashboardPresence(presence, APP_ID, DASHBOARD_SCOPE)) {
            presencesById.set(id, presence)
          }
        }

        // Ensure this tab is represented even if the snapshot was served just
        // before its own upsert became visible to list().
        presencesById.set(presenceId, {
          presenceId,
          status: 'online',
          metadata: { app: APP_ID, scope: DASHBOARD_SCOPE, rigId },
        })

        for (const event of pendingPresenceEvents) applyPresenceEvent(event)
        pendingPresenceEvents.length = 0
        snapshotReady = true

        // Give simultaneous visitors time to receive each other's upsert
        // events before all clients make the same deterministic election.
        startupTimer = window.setTimeout(reconcileLeadership, LEADER_STARTUP_GRACE_MS)
      } catch (error) {
        console.error('[i-Drill] Appwrite dashboard presence initialization failed:', error)
        if (presenceCreated) {
          void services.presences.delete({ presenceId }).catch((cleanupError: unknown) => {
            console.warn('[i-Drill] Could not remove failed dashboard presence:', cleanupError)
          })
        }
      }
    }

    void initialize()

    return () => {
      disposed = true
      isLeader = false
      stopProducer()
      if (reconcileTimer !== undefined) window.clearTimeout(reconcileTimer)
      if (startupTimer !== undefined) window.clearTimeout(startupTimer)

      if (unsubscribePresences) {
        void unsubscribePresences.unsubscribe().catch((error) => {
          console.warn('[i-Drill] Could not unsubscribe from presence events:', error)
        })
      }

      // Delete only this tab's presence. Do not disconnect the shared Realtime
      // client, which may still carry telemetry subscriptions from other hooks.
      if (presenceCreated) {
        void services.presences.delete({ presenceId }).catch((error: unknown) => {
          console.warn('[i-Drill] Could not remove dashboard presence:', error)
        })
      }
    }
  }, [rigId])
}
