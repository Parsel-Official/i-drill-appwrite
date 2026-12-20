import { test, expect } from '@playwright/test'

test('Appwrite dashboard authenticates, reads telemetry, and receives live rows', async ({ page }) => {
  test.setTimeout(90_000)
  const pageErrors: string[] = []
  page.on('pageerror', (error) => pageErrors.push(error.message))

  await page.goto('/', { waitUntil: 'domcontentloaded' })
  await expect(page.locator('header').filter({ hasText: 'i-Drill' })).toBeVisible({ timeout: 30_000 })

  await page.waitForFunction(() => Boolean((window as any).Appwrite), null, { timeout: 20_000 })

  const result = await page.evaluate(async () => {
    const sdk = (window as any).Appwrite
    const client = new sdk.Client()
      .setEndpoint('https://fra.cloud.appwrite.io/v1')
      .setProject('6abaa05d001bc0dcedd8')

    const account = new sdk.Account(client)
    let user: any
    let lastAuthError: unknown
    for (let attempt = 0; attempt < 20; attempt += 1) {
      try {
        user = await account.get()
        break
      } catch (error) {
        lastAuthError = error
        await new Promise((resolve) => window.setTimeout(resolve, 500))
      }
    }
    if (!user) throw lastAuthError ?? new Error('Appwrite anonymous session was not established')
    const tablesDB = new sdk.TablesDB(client)
    const rows = await tablesDB.listRows({
      databaseId: 'i-drill',
      tableId: 'sensor_telemetry',
    })

    const realtime = new sdk.Realtime(client)
    const channel = 'tablesdb.i-drill.tables.sensor_telemetry.rows'

    const liveRow = await new Promise((resolve, reject) => {
      let subscription: any
      const cleanup = () => {
        if (typeof subscription === 'function') subscription()
        else if (typeof subscription?.unsubscribe === 'function') subscription.unsubscribe()
        else if (typeof subscription?.close === 'function') subscription.close()
      }
      const timeout = window.setTimeout(() => {
        cleanup()
        reject(new Error('Timed out waiting for a live telemetry row (45 seconds)'))
      }, 45_000)

      subscription = realtime.subscribe(channel, (event: any) => {
        const row = event?.payload
        if (row?.rig_id !== 'RIG_01') return
        window.clearTimeout(timeout)
        cleanup()
        resolve({
          rigId: row.rig_id,
          sequence: row.sequence,
          timestamp: row.timestamp,
        })
      })
    })

    return {
      userId: user.$id,
      rowCount: rows.total,
      latestRow: rows.rows?.[0] ?? null,
      liveRow,
    }
  })

  console.info('Appwrite live verification result:', result)
  expect(result.userId).toBeTruthy()
  expect(result.rowCount).toBeGreaterThan(0)
  expect(result.latestRow).toBeTruthy()
  expect(result.liveRow).toMatchObject({ rigId: 'RIG_01' })
  expect(result.liveRow).toHaveProperty('sequence')
  expect(result.liveRow).toHaveProperty('timestamp')
  expect(pageErrors).toEqual([])
})
