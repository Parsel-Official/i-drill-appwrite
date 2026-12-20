export function parseTelemetryPayload(value: unknown): Record<string, unknown> | null {
  let parsed: unknown = value

  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed)
    } catch {
      return null
    }
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return null
  }

  return parsed as Record<string, unknown>
}
