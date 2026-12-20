import { test, expect, type Page, type BrowserContext } from '@playwright/test'

const ENDPOINT = 'https://fra.cloud.appwrite.io/v1'
const PROJECT_ID = '6abaa05d001bc0dcedd8'
const FUNCTION_ID = 'i-drill-telemetry-api'

function capturePresenceId(page: Page): () => string | null {
  let presenceId: string | null = null
  page.on('request', (request) => {
    if (!request.url().includes(`/functions/${FUNCTION_ID}/executions`)) return
    try {
      const body = request.postDataJSON()?.body
      if (typeof body === 'string') {
        const parsed = JSON.parse(body)
        if (typeof parsed.presenceId === 'string') presenceId = parsed.presenceId
      }
    } catch {
      // Ignore non-JSON requests; the first heartbeat carries the presence ID.
    }
  })
  return () => presenceId
}

async function openDashboard(context: BrowserContext, rigId: string) {
  const page = await context.newPage()
  const getPresenceId = capturePresenceId(page)
  await page.goto(`/?rigId=${encodeURIComponent(rigId)}`, { waitUntil: 'domcontentloaded' })
  await expect(page.locator('header').filter({ hasText: 'i-Drill' })).toBeVisible({ timeout: 30_000 })
  await page.waitForFunction(() => Boolean((window as any).Appwrite), null, { timeout: 20_000 })
  await expect.poll(() => getPresenceId(), { timeout: 30_000 }).not.toBeNull()
  return { page, presenceId: getPresenceId() as string }
}

async function getStatus(page: Page, rigId: string, presenceId?: string) {
  return page.evaluate(async ({ rigId, presenceId, endpoint, projectId, functionId }) => {
    const sdk = (window as any).Appwrite
    const client = new sdk.Client().setEndpoint(endpoint).setProject(projectId)
    const functions = new sdk.Functions(client)
    const execution = await functions.createExecution({
      functionId,
      body: JSON.stringify({ action: 'status', rigId, ...(presenceId ? { presenceId } : {}) }),
      async: false,
      path: '/',
      method: 'POST',
    })
    if (execution.statusCode >= 400) {
      throw new Error(`Status check failed: ${execution.statusCode} ${execution.responseBody}`)
    }
    return JSON.parse(execution.responseBody)
  }, { rigId, presenceId, endpoint: ENDPOINT, projectId: PROJECT_ID, functionId: FUNCTION_ID })
}

test('Appwrite telemetry elects one producer, hands over on tab close, and stops after last viewer', async ({ context }) => {
  test.setTimeout(150_000)
  const rigId = `E2E_MULTI_TAB_${Date.now()}`
  const first = await openDashboard(context, rigId)
  const second = await openDashboard(context, rigId)

  await expect.poll(async () => {
    const state = await getStatus(first.page, rigId, first.presenceId)
    return state.activeCount
  }, { timeout: 30_000 }).toBe(2)

  const [firstState, secondState] = await Promise.all([
    getStatus(first.page, rigId, first.presenceId),
    getStatus(second.page, rigId, second.presenceId),
  ])
  expect(firstState.activeCount).toBe(2)
  expect(secondState.activeCount).toBe(2)
  expect(Number(firstState.ownerIsCaller) + Number(secondState.ownerIsCaller)).toBe(1)

  const owner = firstState.ownerIsCaller ? first : second
  const standby = firstState.ownerIsCaller ? second : first
  const initialSequence = Math.max(firstState.leaseSequence, secondState.leaseSequence)

  await owner.page.close()

  await expect.poll(async () => {
    const state = await getStatus(standby.page, rigId, standby.presenceId)
    return state.activeCount === 1 && state.ownerIsCaller && state.leaseSequence > initialSequence
  }, { timeout: 30_000, intervals: [500, 1000, 2000] }).toBe(true)

  await standby.page.close()

  await expect.poll(async () => {
    const response = await context.request.post(`${ENDPOINT}/functions/${FUNCTION_ID}/executions`, {
      headers: { 'X-Appwrite-Project': PROJECT_ID, 'Content-Type': 'application/json' },
      data: {
        body: JSON.stringify({ action: 'status', rigId }),
        async: false,
        path: '/',
        method: 'POST',
      },
    })
    expect(response.ok()).toBeTruthy()
    const execution = await response.json()
    return JSON.parse(execution.responseBody)
  }, { timeout: 30_000, intervals: [500, 1000, 2000] }).toMatchObject({
    ok: true,
    activeCount: 0,
    state: 'stopped',
  })
})
