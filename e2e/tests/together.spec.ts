// Two people in two browsers, where one must see what the other did without reloading.
import { expect, test, type Page } from '@playwright/test'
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

/** A ward patient this doctor is responsible for. */
async function ownStay(page: Page) {
  await page.goto('/wards'); await opened(page)
  return page.evaluate(async () => {
    const get = async (path: string) => (await fetch(`/api${path}`, { headers: { authorization: `Bearer ${localStorage.getItem('wayline.token')}` } })).json()
    const { wards } = await get('/care/wards')
    for (const id of wards.flatMap((w: any) => w.beds).flatMap((b: any) => b.stay?.id ?? [])) { const s = await get(`/care/stays/${id}`); if (s.mine && s.status === 'in') return { id: s.id as number, file: s.fileId as number } }
    throw new Error('the demo has no patient on a ward for this doctor')
  })
}

test('a ward medicine reaches the pharmacy, and the packs reach the ward', async ({ browser, baseURL }) => {
  const doctor = await as(browser, 'doctor', baseURL!), pharmacy = await as(browser, 'pharmacy', baseURL!)
  const stay = await ownStay(doctor.page), medicine = `Zinc syrup ${Date.now()}`
  await doctor.page.goto(`/stay/${stay.id}`)
  await doctor.page.getByText('Order a medicine', { exact: true }).click()
  await doctor.page.getByLabel('Medicine', { exact: true }).fill(medicine)
  await doctor.page.getByLabel('Dose', { exact: true }).fill('5 ml')
  await doctor.page.getByRole('button', { name: 'Order medicine' }).click()
  const line = doctor.page.locator('.items > li', { hasText: medicine })
  await expect(line.getByText('Pharmacy asked')).toBeVisible()
  await pharmacy.page.goto('/worklist')
  await pharmacy.page.getByRole('button', { name: new RegExp(`^Send ${medicine}`) }).click()
  await expect(line.getByText('1 pack sent')).toBeVisible()
  await doctor.page.getByRole('button', { name: `Stop ${medicine}` }).click()
  expect([...doctor.broken, ...pharmacy.broken]).toEqual([])
  await doctor.close(); await pharmacy.close()
})

test('another hospital opens a letter without an account and replies', async ({ browser, baseURL }) => {
  const doctor = await as(browser, 'doctor', baseURL!), stay = await ownStay(doctor.page), reply = `Seen today ${Date.now()}`
  await doctor.page.goto(`/patient/${stay.file}`)
  await doctor.page.getByRole('button', { name: 'Refer to another hospital' }).click()
  await doctor.page.getByLabel('Hospital', { exact: true }).fill('Sample Teaching Hospital')
  await doctor.page.getByLabel('Department or doctor').fill('Heart surgery')
  await doctor.page.getByLabel('Why you’re sending them').fill('Please review for surgery.')
  await doctor.page.getByRole('button', { name: 'Write the letter' }).click()
  const link = new URL(await doctor.page.getByRole('textbox', { name: 'Copy the link' }).inputValue())
  const other = await browser.newContext({ baseURL }), page = await other.newPage()
  await page.goto(link.pathname)
  await expect(page.getByText('Please review for surgery.')).toBeVisible()
  await page.getByLabel('Your name and job').fill('Dr. Asad, surgeon')
  await page.getByLabel('Reply', { exact: true }).fill(reply)
  await page.getByRole('button', { name: 'Send reply' }).click()
  await expect(doctor.page.getByText(reply)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Send reply' })).toHaveCount(0)
  await other.close(); await doctor.close()
})
