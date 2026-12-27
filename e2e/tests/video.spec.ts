import { expect, test } from '@playwright/test'
import { as, opened } from './people.ts'

// Chrome plays a test picture and sound in place of a camera, so this is a real call between two browsers.
test('a patient books by video, and the doctor sees and hears them', async ({ browser, baseURL }) => {
  test.setTimeout(120_000)
  const patient = await as(browser, 'patient', baseURL!), doctor = await as(browser, 'doctor', baseURL!)
  const departments = await (await patient.page.request.get('/api/departments')).json()
  const token = async (page: typeof doctor.page) => { await page.goto('/'); return page.evaluate(() => localStorage.getItem('wayline.token')) }
  const headers = { authorization: `Bearer ${await token(doctor.page)}` }
  const [mine] = await (await doctor.page.request.get('/api/staff/queues', { headers })).json()
  expect(departments.flatMap((d: any) => d.queues).find((q: any) => q.id === mine.id).video).toBe(true)

  await patient.page.goto(`/my/book/${mine.id}`); await opened(patient.page)
  await patient.page.getByRole('button', { name: /^\d\d:\d\d$/ }).first().click()
  await patient.page.getByRole('button', { name: 'By video' }).click()
  await patient.page.getByRole('button', { name: /^Book / }).click()
  await patient.page.getByRole('button', { name: 'Join by video' }).click()
  await expect(patient.page).toHaveURL(/\/my\/video/)
  await expect(patient.page.getByText('The doctor will call you by video').first()).toBeVisible()

  const own = `Bearer ${await patient.page.evaluate(() => localStorage.getItem('wayline.patient-token'))}`
  const mineNow = (await (await patient.page.request.get('/api/my/visit', { headers: { authorization: own } })).json()).active.id
  // The doctor finishes whoever is in the room and calls people until it's this patient's turn.
  const at = `/api/staff/queues/${mine.id}`
  let ticket: any
  for (let i = 0; i < 15 && ticket?.id !== mineNow; i++) {
    const board = await (await doctor.page.request.get(at, { headers })).json(), room = board.counters[0].id
    const inside = board.tickets.find((t: any) => t.counterId === room && ['called', 'serving'].includes(t.status))
    if (inside?.id === mineNow) { ticket = inside; break }
    if (inside?.status === 'called') await doctor.page.request.post(`/api/staff/tickets/${inside.id}/start`, { headers, data: {} })
    if (inside) await doctor.page.request.post(`/api/staff/tickets/${inside.id}/complete`, { headers, data: { route: [] } })
    const next = await (await doctor.page.request.post(`${at}/call-next`, { headers, data: { counterId: room } })).json()
    ticket = next.tickets?.find((t: any) => t.counterId === room && ['called', 'serving'].includes(t.status))
  }
  expect(ticket?.id).toBe(mineNow)

  await doctor.page.goto(`/queue/${mine.id}`)
  for (const { page } of [patient, doctor]) {
    await expect(page.getByRole('status').filter({ hasText: 'Connected' })).toBeVisible({ timeout: 30_000 })
    // Moving pictures and a live sound track have really arrived.
    await expect.poll(() => page.locator('.call-stage > video').first().evaluate((v: HTMLVideoElement) => v.videoWidth > 0 && v.currentTime > 0.5 && (v.srcObject as MediaStream).getAudioTracks().some((t) => t.readyState === 'live'))).toBe(true)
  }
  if (process.env.SHOTS) { await patient.page.screenshot({ path: `${process.env.SHOTS}/video-patient.png` }); await doctor.page.screenshot({ path: `${process.env.SHOTS}/video-doctor.png` }) }
  // Leaving and joining again connects again.
  await patient.page.getByRole('button', { name: 'Leave the video' }).click()
  await expect(doctor.page.getByText('Waiting for the other person to join.')).toBeVisible()
  await patient.page.getByRole('button', { name: 'Join again' }).click()
  await expect(doctor.page.getByRole('status').filter({ hasText: 'Connected' })).toBeVisible({ timeout: 30_000 })

  await doctor.page.request.post(`/api/staff/tickets/${ticket.id}/start`, { headers, data: {} })
  await doctor.page.request.post(`/api/staff/tickets/${ticket.id}/complete`, { headers, data: { route: [] } })
  await expect(patient.page.getByText('No video visit is open.')).toBeVisible()
  expect([...patient.broken, ...doctor.broken]).toEqual([])
  await patient.close(); await doctor.close()
})
