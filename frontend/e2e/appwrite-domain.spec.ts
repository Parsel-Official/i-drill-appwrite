import { test, expect, type Page } from '@playwright/test'

const ENDPOINT = 'https://fra.cloud.appwrite.io/v1'
const PROJECT_ID = '6abaa05d001bc0dcedd8'
const FUNCTION_ID = 'i-drill-telemetry-api'

async function invoke(page: Page, action: string, payload: Record<string, unknown> = {}) {
  return page.evaluate(async ({ action, payload, endpoint, projectId, functionId }) => {
    const sdk = (window as any).Appwrite
    const client = new sdk.Client().setEndpoint(endpoint).setProject(projectId)
    const functions = new sdk.Functions(client)
    const execution = await functions.createExecution({
      functionId,
      body: JSON.stringify({ action, ...payload }),
      async: false,
      path: '/',
      method: 'POST',
    })
    let data: any = {}
    try { data = execution.responseBody ? JSON.parse(execution.responseBody) : {} } catch {}
    return { statusCode: execution.statusCode, data }
  }, { action, payload, endpoint: ENDPOINT, projectId: PROJECT_ID, functionId: FUNCTION_ID })
}

test('Appwrite domain API isolates maintenance data and reports real telemetry', async ({ page }) => {
  test.setTimeout(90_000)
  const rigId = `E2E_DOMAIN_${Date.now()}`
  await page.goto('/maintenance', { waitUntil: 'domcontentloaded' })
  await expect(page.locator('header').filter({ hasText: 'i-Drill' })).toBeVisible({ timeout: 30_000 })
  await page.waitForFunction(() => Boolean((window as any).Appwrite), null, { timeout: 20_000 })

  const created = await invoke(page, 'maintenance.schedules.create', {
    rig_id: rigId,
    component: 'E2E pump',
    maintenance_type: 'inspection',
    scheduled_date: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    estimated_duration_hours: 2,
    priority: 'low',
    status: 'scheduled',
    notes: 'Automated Appwrite domain API integration test',
  })
  expect(created.statusCode).toBe(201)
  expect(created.data.schedule.owner_user_id).toBeTruthy()
  expect(created.data.schedule.rig_id).toBe(rigId)

  const listed = await invoke(page, 'maintenance.schedules.list', { rigId })
  expect(listed.statusCode).toBe(200)
  expect(listed.data.rows).toHaveLength(1)
  expect(listed.data.rows[0].$id).toBe(created.data.schedule.$id)

  const removed = await invoke(page, 'maintenance.schedules.delete', { scheduleId: created.data.schedule.$id })
  expect(removed.statusCode).toBe(200)

  const afterDelete = await invoke(page, 'maintenance.schedules.list', { rigId })
  expect(afterDelete.data.rows).toHaveLength(0)

  const performance = await invoke(page, 'reporting.performance', {
    rigId: 'RIG_01',
    startTime: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    endTime: new Date().toISOString(),
  })
  expect(performance.statusCode).toBe(200)
  expect(performance.data.source).toBe('appwrite_telemetry')
  expect(performance.data.report.sample_count).toBeGreaterThan(0)

  const noModel = await invoke(page, 'predictions.rul', { rigId: 'RIG_01', lookbackHours: 24, modelType: 'lstm' })
  expect(noModel.statusCode).toBe(409)
  expect(noModel.data.code).toBe('model_not_deployed')

  const registry = await invoke(page, 'mlops.models.list')
  expect(registry.statusCode).toBe(200)
  expect(Array.isArray(registry.data.rows)).toBeTruthy()

  const candidate = await invoke(page, 'mlops.models.register', {
    model_name: `e2e-model-${Date.now()}`,
    model_version: '0.0.1',
    model_type: 'test-metadata',
    stage: 'candidate',
    metrics: { validation_passed: false },
    parameters: { purpose: 'Appwrite registry integration test' },
  })
  expect(candidate.statusCode).toBe(201)
  const blockedPromotion = await invoke(page, 'mlops.models.promote', {
    modelId: candidate.data.model.$id,
    stage: 'production',
  })
  expect(blockedPromotion.statusCode).toBe(409)
  expect(blockedPromotion.data.code).toBe('production_gate_failed')

  const training = await invoke(page, 'mlops.training.request', {
    model_name: 'e2e-anomaly',
    experiment_name: `e2e-run-${Date.now()}`,
  })
  expect(training.statusCode).toBe(409)
  expect(training.data.code).toBe('training_runtime_unavailable')
  expect(training.data.run.status).toBe('blocked_no_runtime')
})
