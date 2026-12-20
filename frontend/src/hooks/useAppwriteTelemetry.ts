import { useEffect, useState } from 'react'
import { appwriteEnabled, ensureAppwriteSession, getAppwriteRuntime } from '@/services/appwrite/client'
import { parseTelemetryPayload } from '@/services/appwrite/telemetry'

export interface AppwriteTelemetryMessage {
  message_type: 'sensor_data'
  data: Record<string, unknown>
  timestamp: string
}

interface AppwriteTelemetryState {
  enabled: boolean
  data: AppwriteTelemetryMessage | null
  isConnected: boolean
  error: Error | null
}

/**
 * Subscribes to the shared telemetry table. The producer is elected separately
 * by useAppwriteDashboardSession; every viewer consumes the same Appwrite rows.
 */
export function useAppwriteTelemetry(rigId: string): AppwriteTelemetryState {
  const [data, setData] = useState<AppwriteTelemetryMessage | null>(null)
  const [isConnected, setIsConnected] = useState(false)
  const [error, setError] = useState<Error | null>(null)

  const services = getAppwriteRuntime()
  const enabled = appwriteEnabled && services !== null

  useEffect(() => {
    if (!enabled || !services) return

    let disposed = false
    let unsubscribe: { unsubscribe: () => Promise<void> } | undefined

    const connect = async () => {
      try {
        await ensureAppwriteSession()
        if (disposed) return

        const channel = 'tablesdb.' + services.databaseId + '.tables.' + services.telemetryTableId + '.rows'
        unsubscribe = await services.realtime.subscribe(channel, (event: any) => {
          const row = event?.payload as Record<string, any> | undefined
          if (!row || row.rig_id !== rigId) return

          const payload = parseTelemetryPayload(row.payload)
          if (!payload) return

          setData({
            message_type: 'sensor_data',
            data: payload,
            timestamp: String(row.timestamp ?? payload.timestamp ?? new Date().toISOString()),
          })
        })

        if (!disposed) {
          setIsConnected(true)
          setError(null)
        }
      } catch (cause) {
        if (!disposed) {
          setIsConnected(false)
          setError(cause instanceof Error ? cause : new Error(String(cause)))
        }
      }
    }

    void connect()

    return () => {
      disposed = true
      setIsConnected(false)
      if (unsubscribe) void unsubscribe.unsubscribe().catch((cause) => {
        console.warn('[i-Drill] Could not unsubscribe from telemetry:', cause)
      })
    }
  }, [enabled, rigId, services])

  return { enabled, data, isConnected, error }
}
