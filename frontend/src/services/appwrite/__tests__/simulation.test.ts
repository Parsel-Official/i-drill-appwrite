import { describe, expect, it } from 'vitest'
import { generateSimulatedSensorData } from '../simulation'

describe('generateSimulatedSensorData', () => {
  it('returns the sensor fields consumed by the live monitoring dashboard', () => {
    const sample = generateSimulatedSensorData()

    expect(sample.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(sample.status === 'normal' || sample.status === 'anomaly').toBe(true)

    const requiredNumericFields = [
      'depth',
      'wob',
      'rpm',
      'torque',
      'rop',
      'mud_flow',
      'mud_pressure',
      'mud_temperature',
      'bit_temperature',
      'motor_temperature',
      'surface_temperature',
      'internal_temperature',
      'pump_pressure',
      'annulus_pressure',
      'standpipe_pressure',
      'casing_pressure',
      'flow_in',
      'flow_out',
      'hook_load',
      'block_position',
    ] as const

    for (const field of requiredNumericFields) {
      expect(Number.isFinite(sample[field])).toBe(true)
    }
  })

  it('respects the configured base depth, WOB, and RPM within the generator variation', () => {
    const sample = generateSimulatedSensorData(7000, 42000, 140)

    expect(sample.depth).toBeGreaterThanOrEqual(6990)
    expect(sample.depth).toBeLessThanOrEqual(7010)
    expect(sample.wob).toBeGreaterThanOrEqual(35000)
    expect(sample.wob).toBeLessThanOrEqual(55000)
    expect(sample.rpm).toBeGreaterThanOrEqual(100)
    expect(sample.rpm).toBeLessThanOrEqual(200)
  })
})
