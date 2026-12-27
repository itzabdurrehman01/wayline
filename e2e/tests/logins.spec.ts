import { expect, test, type Page } from '@playwright/test'
import { credentials } from './people.ts'

/** Swaps the short-lived token for one the server refuses, as if the 15 minutes were over. */
const runOut = (page: Page, key: string) => page.evaluate((k) => { const [head, body] = localStorage.getItem(k)!.split('.'); localStorage.setItem(k, `${head}.${body}.over`) }, key)
const tokenOf = (page: Page, key: string) => page.evaluate((k) => localStorage.getItem(k), key)

for (const [who, path, start, key, area] of [['staff', '/portal/doctor', '/home', 'wayline.token', '/auth/me'], ['patient', '/portal/patient', '/my', 'wayline.patient-token', '/my/visit']] as const) {
  test(`a ${who} login renews itself, and logging out ends it`, async ({ page }) => {
    const { email, password } = await credentials(who === 'staff' ? 'doctor' : 'patient')
    await page.goto(path)
    await expect(page.getByText(/enter the demo/i)).toHaveCount(0)
    const own = page.getByRole('button', { name: 'Use a Wayline password instead' }), field = page.locator('input[name=password]')
    await own.or(field).first().waitFor()
    if (await own.isVisible()) await own.click() // offered where Clerk is set up
    await page.getByLabel('Email').fill(email)
    await field.fill(password)
    await page.getByRole('button', { name: 'Log in', exact: true }).last().click()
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

test('nobody can log in as the invented people', async ({ request }) => {
  for (const role of ['admin', 'doctor', 'patient']) {
    expect((await request.post('/api/auth/demo', { data: { role } })).status()).toBe(404)
    expect((await request.post('/api/auth/login', { data: { email: `${role}@demo.test`, password: 'demo-pass-123' } })).status()).toBe(401)
  }
})
