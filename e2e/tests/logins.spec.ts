import { expect, test, type Page } from '@playwright/test'

/** Swaps the short-lived token for one the server refuses, as if the 15 minutes were over. */
const runOut = (page: Page, key: string) => page.evaluate((k) => { const [head, body] = localStorage.getItem(k)!.split('.'); localStorage.setItem(k, `${head}.${body}.over`) }, key)
const tokenOf = (page: Page, key: string) => page.evaluate((k) => localStorage.getItem(k), key)

for (const [who, path, start, key, area] of [['staff', '/portal/doctor', '/home', 'wayline.token', '/auth/me'], ['patient', '/portal/patient', '/my', 'wayline.patient-token', '/my/visit']] as const) {
  test(`a ${who} login renews itself, and logging out ends it`, async ({ page }) => {
    await page.goto(path)
    await page.getByRole('button', { name: /demo/i }).first().click()
    await page.waitForURL(`**${start}`)
    await runOut(page, key)
    const old = await tokenOf(page, key)
    await page.reload()
    await expect(page.locator('main h1').first()).toBeVisible()
    expect(page.url()).toContain(start)
    const now = await tokenOf(page, key)
    expect(now).not.toBe(old)

    expect((await page.request.get(`/api${area}`, { headers: { authorization: `Bearer ${now}` } })).status()).toBe(200)
    await page.request.post('/api/auth/logout', { headers: { authorization: `Bearer ${now}` } })
    await page.reload()
    await expect.poll(() => tokenOf(page, key)).toBeNull()
  })
}

test('the API page lists the calls and finds one', async ({ page }) => {
  await page.goto('/developers')
  await expect(page.getByRole('heading', { name: 'Wayline API' })).toBeVisible()
  await page.getByRole('searchbox', { name: 'Find a call' }).fill('prescriptions')
  await expect(page.getByText('/api/care/tickets/:id/prescriptions').or(page.getByText('/api/care/tickets/{id}/prescriptions')).first()).toBeVisible()
})
