import { expect, test } from '@playwright/test'
import { as, opened, sideways } from './people.ts'

test('staff can switch their pages to Urdu and back, and clinical pages stay in English', async ({ browser, baseURL }) => {
  const { page, broken, close } = await as(browser, 'doctor', baseURL!)
  await page.goto('/home'); await opened(page)
  await page.getByRole('button', { name: /your account/ }).click()
  await page.getByRole('button', { name: 'اردو' }).click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await expect(page.getByRole('link', { name: 'ڈیوٹی روسٹر' }).first()).toBeVisible()
  expect(await sideways(page)).toBeLessThanOrEqual(0)
  await page.goto('/wards'); await opened(page)
  await expect(page.locator('main')).toHaveAttribute('lang', 'en')
  await expect(page.locator('main').getByRole('heading', { name: 'Beds' })).toBeVisible()
  await page.getByRole('button', { name: /آپ کا اکاؤنٹ/ }).click()
  await page.getByRole('button', { name: 'English' }).click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
  await page.goto('/'); await expect(page.locator('html')).not.toHaveAttribute('dir', 'rtl')
  expect(broken).toEqual([]); await close()
})
test('working pages fit in Urdu on a small screen', async ({ browser, baseURL }) => {
  for (const [role, paths] of [['reception', ['/home', '/arrivals', '/visitors']], ['cashier', ['/cashier', '/books']], ['pharmacy', ['/stock']], ['support', ['/jobs']]] as const) {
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
