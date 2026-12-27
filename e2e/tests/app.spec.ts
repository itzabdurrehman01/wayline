// The React Native app, as it runs in a browser at /app/.
import { expect, test } from '@playwright/test'
import { as } from './people.ts'

test('the phone app asks the hospital a question', async ({ browser, baseURL }) => {
  const { page, broken, close } = await as(browser, 'patient', baseURL!, { width: 390 })
  await page.goto('/app/')
  await page.getByRole('button', { name: 'Ask the hospital' }).click()
  await page.getByLabel('Your message').fill('Can my father get a wheelchair at the gate?')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(page.getByText('Can my father get a wheelchair at the gate?').last()).toBeVisible()
  await expect(page.getByText('Waiting for an answer').first()).toBeVisible()
  expect(broken).toEqual([])
  await close()
})

test('the phone app shows prices and asks for a medicine again', async ({ browser, baseURL }) => {
  const { page, close } = await as(browser, 'patient', baseURL!, { width: 390 })
  await page.goto('/app/')
  await page.getByRole('button', { name: 'What things cost' }).click()
  await page.getByLabel('Search prices').fill('kidney')
  await expect(page.getByText('Kidney function')).toBeVisible()
  await page.goto('/app/health')
  await page.getByRole('button', { name: 'Ask for more' }).first().click()
  await page.getByRole('button', { name: 'Send to the doctor' }).click()
  await expect(page.getByText('Waiting for the doctor’s answer')).toBeVisible()
  await close()
})
