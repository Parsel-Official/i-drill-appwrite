import { describe, expect, it } from 'vitest'
import { parseTelemetryPayload } from '../telemetry'

describe('parseTelemetryPayload', () => {
  it('parses JSON text stored in an Appwrite text column', () => {
    const payload = { timestamp: '2026-12-20T00:00:00.000Z', rpm: 150 }

    expect(parseTelemetryPayload(JSON.stringify(payload))).toEqual(payload)
  })

  it('accepts an already-decoded object for backward compatibility', () => {
    const payload = { rpm: 150 }

    expect(parseTelemetryPayload(payload)).toEqual(payload)
  })

  it('rejects malformed JSON and non-object values', () => {
    expect(parseTelemetryPayload('{broken')).toBeNull()
    expect(parseTelemetryPayload('null')).toBeNull()
    expect(parseTelemetryPayload('[]')).toBeNull()
    expect(parseTelemetryPayload(42)).toBeNull()
  })
})
