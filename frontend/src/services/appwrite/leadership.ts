export interface DashboardPresence {
  presenceId?: string
  $id?: string
  userId?: string
  status?: string
  metadata?: Record<string, unknown>
}

export function getPresenceId(presence: DashboardPresence): string {
  return String(presence.presenceId ?? presence.$id ?? '')
}

export function isDashboardPresence(
  presence: DashboardPresence,
  appId = 'i-drill',
  scope = 'dashboard',
): boolean {
  return (
    presence.status === 'online' &&
    presence.metadata?.app === appId &&
    presence.metadata?.scope === scope
  )
}

/**
 * All clients elect the same active tab using a locale-independent ordering.
 * Presence IDs are unique, so this gives one deterministic leader without
 * depending on browser clocks or server timestamp fields.
 */
export function electDashboardLeader(
  entries: Iterable<[string, DashboardPresence]>,
): string | null {
  const candidates: string[] = []

  for (const [id, presence] of entries) {
    if (id && isDashboardPresence(presence)) candidates.push(id)
  }

  candidates.sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))
  return candidates[0] ?? null
}
