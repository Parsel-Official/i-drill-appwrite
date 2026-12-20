import { describe, expect, it } from 'vitest'
import { electDashboardLeader, getPresenceId, isDashboardPresence } from '../leadership'

describe('Appwrite dashboard presence leadership', () => {
  const first = {
    presenceId: 'presence-a',
    status: 'online',
    metadata: { app: 'i-drill', scope: 'dashboard' },
  }
  const second = {
    presenceId: 'presence-b',
    status: 'online',
    metadata: { app: 'i-drill', scope: 'dashboard' },
  }

  it('reads the Appwrite presenceId field', () => {
    expect(getPresenceId(first)).toBe('presence-a')
  })

  it('only treats online i-Drill dashboard presences as active viewers', () => {
    expect(isDashboardPresence(first)).toBe(true)
    expect(isDashboardPresence({ ...first, status: 'away' })).toBe(false)
    expect(isDashboardPresence({
      ...first,
      metadata: { app: 'another-app', scope: 'dashboard' },
    })).toBe(false)
    expect(isDashboardPresence({
      ...first,
      metadata: { app: 'i-drill', scope: 'settings' },
    })).toBe(false)
  })

  it('elects the same leader regardless of event or snapshot order', () => {
    expect(electDashboardLeader([
      ['presence-b', second],
      ['presence-a', first],
    ])).toBe('presence-a')
    expect(electDashboardLeader([
      ['presence-a', first],
      ['presence-b', second],
    ])).toBe('presence-a')
  })

  it('returns no leader when there are no active dashboard viewers', () => {
    expect(electDashboardLeader([])).toBeNull()
    expect(electDashboardLeader([
      ['presence-b', { ...second, status: 'offline' }],
    ])).toBeNull()
  })
})
