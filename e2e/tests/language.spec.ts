import { expect, test } from '@playwright/test'
import { as, opened, sideways } from './people.ts'

test('staff can switch their pages to Urdu and back', async ({ browser, baseURL }) => {
  const { page, broken, close } = await as(browser, 'doctor', baseURL!)
  await page.goto('/home'); await opened(page)
  await page.getByRole('button', { name: /your account/ }).click()
  await page.getByRole('button', { name: 'اردو' }).click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await expect(page.getByRole('link', { name: 'ڈیوٹی روسٹر' }).first()).toBeVisible()
  expect(await sideways(page)).toBeLessThanOrEqual(0)
  // The demo shows ward pages in Urdu, and says that it's a draft.
  await page.goto('/wards'); await opened(page)
  await expect(page.locator('main').getByRole('heading', { name: 'بستر', exact: true })).toBeVisible()
  await expect(page.getByRole('note')).toBeVisible()
  await page.getByRole('button', { name: /آپ کا اکاؤنٹ/ }).click()
  await page.getByRole('button', { name: 'English' }).click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
  await page.goto('/'); await expect(page.locator('html')).not.toHaveAttribute('dir', 'rtl')
  expect(broken).toEqual([]); await close()
})
test('working pages fit in Urdu on a small screen', async ({ browser, baseURL }) => {
  for (const [role, paths] of [['reception', ['/home', '/arrivals', '/visitors']], ['cashier', ['/cashier', '/books']], ['pharmacy', ['/stock', '/worklist']], ['support', ['/jobs', '/ambulances']], ['nurse', ['/round', '/wards', '/monitors', '/maternity', '/vaccines']], ['emergency', ['/board']], ['admin', ['/admin', '/admin/insights', '/admin/system', '/admin/setup', '/admin/wards', '/admin/prices']]] as const) {
    const { page, broken, close } = await as(browser, role, baseURL!, { width: 390, staffLanguage: 'ur' })
    for (const path of paths) { await page.goto(path); await opened(page); expect(await sideways(page), `${role} ${path}`).toBeLessThanOrEqual(0) }
    expect(broken).toEqual([]); await close()
  }
})
test('the pharmacy sees each branch’s shelf', async ({ browser, baseURL }) => {
  const { page, close } = await as(browser, 'pharmacy', baseURL!)
  await page.goto('/stock'); await opened(page)
  await page.locator('.title select').selectOption({ label: 'Canal Road clinic' })
  await expect(page).toHaveURL(/branch=/)
  await expect(page.getByText(/packs? at Civil Lines/).first()).toBeVisible()
  await page.getByRole('button', { name: /^Move batch/ }).first().click()
  await expect(page.getByRole('dialog')).toContainText('Move to the other shelf')
  await close()
})
test('Urdu clinical pages keep blood groups, medicines and notes as they were written, and letters in English', async ({ browser, baseURL }) => {
  const { page, broken, close } = await as(browser, 'lab', baseURL!, { staffLanguage: 'ur' })
  await page.goto('/blood'); await opened(page)
  // The first and last letters must sit in the English order: on this kind of page "O−" can easily turn into "−O".
  const group = page.locator('main').getByText('O−').first()
  await expect(group).toBeVisible()
  expect(await group.evaluate((e) => {
    const text = [...e.childNodes].find((n) => n.nodeType === 3 && n.textContent!.includes('O−'))!, at = text.textContent!.indexOf('O−')
    const x = (i: number) => { const r = document.createRange(); r.setStart(text, i); r.setEnd(text, i + 1); return r.getBoundingClientRect().left }
    return x(at) < x(at + 1)
  })).toBe(true)
  expect(broken).toEqual([]); await close()
  const doctor = await as(browser, 'doctor', baseURL!, { staffLanguage: 'ur' })
  await doctor.page.goto('/wards'); await opened(doctor.page)
  const stay = await doctor.page.locator('main a[href^="/stay/"]').first().getAttribute('href')
  await doctor.page.goto(stay!); await opened(doctor.page)
  await expect(doctor.page.locator('main').getByRole('heading', { name: 'وارڈ کی ادویات' })).toBeVisible()
  expect(await sideways(doctor.page)).toBeLessThanOrEqual(0)
  await doctor.page.goto(`${stay}/letter`)
  await expect(doctor.page.locator('main')).toHaveAttribute('lang', 'en')
  expect(doctor.broken).toEqual([]); await doctor.close()
})
