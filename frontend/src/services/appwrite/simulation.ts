export interface SimulatedSensorData {
  timestamp: string
  depth: number
  wob: number
  rpm: number
  torque: number
  rop: number
  mud_flow: number
  mud_pressure: number
  mud_temperature: number
  bit_temperature: number
  motor_temperature: number
  surface_temperature: number
  internal_temperature: number
  pump_pressure: number
  annulus_pressure: number
  standpipe_pressure: number
  casing_pressure: number
  flow_in: number
  flow_out: number
  hook_load: number
  block_position: number
  status: 'normal' | 'anomaly'
}

/**
 * Browser-hosted simulator used by the Appwrite deployment.
 * It preserves the parameter ranges and anomaly behavior of the existing
 * local RealTimeMonitoring demo generator.
 */
export function generateSimulatedSensorData(
  baseDepth = 5000,
  baseWOB = 45000,
  baseRPM = 150,
): SimulatedSensorData {
  const now = new Date()
  const variation = 0.05
  const randomVariation = () => 1 + (Math.random() - 0.5) * 2 * variation

  const shouldHaveAnomaly = Math.random() < 0.2
  const anomalyMultiplier = shouldHaveAnomaly ? 1 + Math.random() * 0.5 : 1

  const bitTempAnomaly = Math.random() < 0.15
  const motorTempAnomaly = Math.random() < 0.12
  const pumpPressureAnomaly = Math.random() < 0.18
  const flowAnomaly = Math.random() < 0.1

  return {
    timestamp: now.toISOString(),
    depth: baseDepth + Math.sin(Date.now() / 10000) * 10,
    wob: Math.max(35000, Math.min(55000, baseWOB * randomVariation() * (shouldHaveAnomaly && Math.random() < 0.5 ? anomalyMultiplier : 1))),
    rpm: Math.max(100, Math.min(200, baseRPM * randomVariation() * (shouldHaveAnomaly && Math.random() < 0.5 ? anomalyMultiplier : 1))),
    torque: Math.max(6000, Math.min(10000, 8000 * randomVariation() * (shouldHaveAnomaly && Math.random() < 0.5 ? anomalyMultiplier : 1))),
    rop: Math.max(15, Math.min(35, 25.5 * randomVariation())),
    mud_flow: flowAnomaly ? (Math.random() < 0.5 ? 550 : 750) : 650 * randomVariation(),
    mud_pressure: 2800 * randomVariation(),
    mud_temperature: bitTempAnomaly ? 90 + Math.random() * 5 : 75 + Math.random() * 5,
    bit_temperature: bitTempAnomaly ? 125 + Math.random() * 10 : 110 + Math.random() * 10,
    motor_temperature: motorTempAnomaly ? 105 + Math.random() * 10 : 85 + Math.random() * 10,
    surface_temperature: 25 + Math.random() * 5,
    internal_temperature: motorTempAnomaly ? 110 + Math.random() * 10 : 95 + Math.random() * 10,
    pump_pressure: pumpPressureAnomaly ? 3600 + Math.random() * 200 : 3200 * randomVariation(),
    annulus_pressure: 2500 * randomVariation(),
    standpipe_pressure: 3000 * randomVariation(),
    casing_pressure: 2400 * randomVariation(),
    flow_in: flowAnomaly ? (Math.random() < 0.5 ? 550 : 750) : 650 * randomVariation(),
    flow_out: flowAnomaly ? (Math.random() < 0.5 ? 540 : 740) : 645 * randomVariation(),
    hook_load: 125000 + Math.random() * 5000,
    block_position: 500 + Math.sin(Date.now() / 5000) * 5,
    status: shouldHaveAnomaly ? 'anomaly' : 'normal',
  }
}
