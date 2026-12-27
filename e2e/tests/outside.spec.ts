// What happens outside the staff pages: asking for an ambulance, a supplier's answer, and the phone app's newer pages.
import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { as, credentials, opened, sideways } from './people.ts'

const rules = async (page: Parameters<typeof opened>[0]) => (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()).violations.map((v) => `${v.id}: ${v.nodes[0].target.join(' ')}`)

test('anyone can ask for an ambulance, follow it, and see it sent', async ({ browser, baseURL }) => {
  test.setTimeout(120_000)
  const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 800 } }), page = await context.newPage()
  await page.goto('/ambulance')
  await expect(page.locator('a[href^="tel:"]').first()).toBeVisible() // calling always comes first
  expect(await rules(page)).toEqual([])
  const what = `Browser test ${Date.now() % 100000}`
  await page.getByLabel('What happened?').fill(what)
  await page.getByLabel('Where are you?').fill('Street 9, by the park')
  await page.getByLabel('Your phone number').fill(`0300${String(Date.now()).slice(-7)}`)
  await page.getByRole('button', { name: 'Ask for an ambulance' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'We have your request' })).toBeVisible()
  expect(await sideways(page)).toBeLessThanOrEqual(0)

  const desk = await as(browser, 'reception', baseURL!)
  await desk.page.goto('/ambulances')
  await expect(desk.page.getByText(what).first()).toBeVisible()
  // In the sample hospital a helper sends the van.
  await expect(page.getByRole('heading', { level: 1 })).not.toHaveText('We have your request', { timeout: 90_000 })
  expect(desk.broken).toEqual([]); await desk.close(); await context.close()
})
test('a supplier opens an order from its link and says when it will come', async ({ browser, baseURL }) => {
  const { page, broken, close } = await as(browser, 'pharmacy', baseURL!)
  await page.goto('/stock'); await opened(page)
  const id = await page.evaluate(async () => {
    const headers = { authorization: `Bearer ${localStorage.getItem('wayline.token')}`, 'content-type': 'application/json' }
    const { medicines } = await (await fetch('/api/stock', { headers })).json(), m = medicines.find((x: { supplierId: number | null }) => x.supplierId)
    return (await (await fetch('/api/stock/orders', { method: 'POST', headers, body: JSON.stringify({ supplierId: m.supplierId, lines: [{ medicineId: m.id, packs: 5 }] }) })).json()).id
  })
  await page.goto(`/stock/orders/${id}`)
  await page.getByRole('button', { name: 'Send to supplier' }).click()
  const link = await page.getByText('See what the supplier sees').getAttribute('href')
  const context = await browser.newContext({ baseURL }), supplier = await context.newPage()
  await supplier.goto(link!)
  await supplier.getByLabel('Delivery day').fill(new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10))
  expect(await rules(supplier)).toEqual([])
  await supplier.getByRole('button', { name: 'Send answer' }).click()
  await expect(supplier.getByText(/You’ll deliver it on/).first()).toBeVisible()
  await page.reload()
  await expect(page.getByText(/will deliver it on/).first()).toBeVisible()
  expect(broken).toEqual([]); await context.close(); await close()
})
test('the phone app shows scans and letters, and books a video visit', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } }), page = await context.newPage(), broken: string[] = []
  page.on('pageerror', (e) => broken.push(e.message))
  await page.goto('/app/')
  const { email, password } = await credentials('patient')
  await page.getByRole('textbox', { name: 'Email' }).fill(email)
  await page.locator('input[type=password]').fill(password)
  await page.getByRole('button', { name: 'Log in', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Book', exact: true }).first()).toBeVisible()
  for (const [path, title] of [['scans', /scans/i], ['letters', /letters/i]] as const) {
    await page.goto(`/app/${path}`)
    await expect(page.getByText(title).first()).toBeVisible()
    expect(await sideways(page)).toBeLessThanOrEqual(0)
  }
  await page.goto('/app/')
  await page.getByRole('button', { name: 'Book', exact: true }).first().click()
  await page.getByRole('radio', { name: /^\d\d:\d\d$/ }).first().click()
  await page.getByText('By video', { exact: true }).click()
  await page.getByRole('button', { name: /^Book / }).click()
  await expect(page.getByRole('button', { name: 'Join by video' }).first()).toBeVisible()
  expect(broken).toEqual([]); await context.close()
})
