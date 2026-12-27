// Two people in two browsers, where one must see what the other did without reloading.
import { expect, test } from '@playwright/test'
import { as, opened } from './people.ts'

test('a patient asks, reception answers, and the patient sees it live', async ({ browser, baseURL }) => {
  const patient = await as(browser, 'patient', baseURL!), desk = await as(browser, 'reception', baseURL!)
  const question = `Is the lab open on Sunday? ${Date.now()}`
  await patient.page.goto('/my/ask')
  await patient.page.getByLabel('Your message').fill(question)
  await patient.page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(patient.page.getByText(question)).toBeVisible()

  await desk.page.goto('/questions')
  const row = desk.page.locator('.letters > li', { hasText: question })
  await row.getByRole('button', { name: 'Answer' }).click()
  await row.getByLabel('Your answer').fill('Yes, from 8 until 2.')
  await row.getByRole('button', { name: 'Send answer' }).click()

  await expect(patient.page.getByText('Yes, from 8 until 2.')).toBeVisible()
  expect([...patient.broken, ...desk.broken]).toEqual([])
  await patient.close(); await desk.close()
})

test('a patient asks for a medicine again and the doctor approves it', async ({ browser, baseURL }) => {
  const patient = await as(browser, 'patient', baseURL!), doctor = await as(browser, 'doctor', baseURL!)
  const note = `Two tablets left ${Date.now()}`
  await patient.page.goto('/my/record/medicines')
  await patient.page.getByRole('button', { name: 'Ask for more' }).first().click()
  await patient.page.getByLabel(/Anything the doctor should know/).fill(note)
  await patient.page.getByRole('button', { name: 'Send to the doctor' }).click()
  await expect(patient.page.getByText('Waiting for the doctor’s answer')).toBeVisible()

  await doctor.page.goto('/repeats')
  await doctor.page.locator('.letters > li', { hasText: note }).getByRole('button', { name: /^Approve/ }).click()
  await expect(patient.page.getByRole('button', { name: 'Get a pharmacy token' })).toBeVisible()

  await patient.page.getByRole('button', { name: 'Get a pharmacy token' }).click()
  await expect(patient.page.getByText(/^P-\d{3,}$/).first()).toBeVisible()
  await patient.close(); await doctor.close()
})

test('a patient joins a queue, and leaving it frees the place', async ({ browser, baseURL }) => {
  const { page, broken, close } = await as(browser, 'patient', baseURL!)
  await page.goto('/my/doctors')
  await page.getByRole('button', { name: /Join now/ }).first().click()
  await expect(page).toHaveURL(/\/my\/?$/)
  await expect(page.getByText(/^[A-Z]+-\d{3,}$/).first()).toBeVisible()
  await page.getByRole('button', { name: 'Leave the queue' }).click()
  await page.getByRole('dialog').getByRole('button', { name: /Leave/ }).click()
  await expect(page.getByText('Shortest waits now')).toBeVisible()
  expect(broken).toEqual([])
  await close()
})

test('a patient books a time and cancels it', async ({ browser, baseURL }) => {
  const { page, close } = await as(browser, 'patient', baseURL!)
  await page.goto('/my/doctors')
  await page.getByRole('link', { name: /Book/ }).first().click()
  await opened(page)
  await page.getByRole('button', { name: /^\d\d:\d\d$/ }).first().click()
  await page.getByRole('button', { name: /^Book / }).click()
  await expect(page).toHaveURL(/appointments/)
  await page.getByRole('button', { name: 'Cancel', exact: true }).first().click()
  await page.getByRole('dialog').getByRole('button', { name: /Cancel/ }).last().click()
  await expect(page.getByText('No appointments yet.')).toBeVisible()
  await close()
})
