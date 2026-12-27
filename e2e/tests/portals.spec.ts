// Every page in every portal's menu opens, fits the screen and shows no error.
import { expect, test } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { as, opened, sideways, type Role } from './people.ts'

const STAFF: Role[] = ['reception', 'nurse', 'doctor', 'emergency', 'lab', 'imaging', 'pharmacy', 'cashier', 'support', 'admin']
for (const role of STAFF) for (const width of [1280, 390]) test(`${role}: every page opens at ${width} px`, async ({ browser, baseURL }) => {
  test.setTimeout(150_000)
  const { page, broken, close } = await as(browser, role, baseURL!, { width })
  await page.goto('/home')
  await opened(page)
  const links = await page.locator('#side a[href^="/"]:not([target])').evaluateAll((all) => [...new Set(all.map((a) => a.getAttribute('href')!))].filter((h) => h !== '/'))
  expect(links.length).toBeGreaterThan(4)
  for (const link of links) await test.step(link, async () => {
    await page.goto(link)
    await opened(page)
    await expect(page).toHaveURL(new RegExp(`${link}$`))
    expect(await page.locator('main .error[role=alert]').allTextContents()).toEqual([])
    expect(await sideways(page), 'nothing is wider than the screen').toBeLessThanOrEqual(0)
  })
  expect(broken).toEqual([])
  await close()
})

test('a person can’t open another portal’s pages', async ({ browser, baseURL }) => {
  const nurse = await as(browser, 'nurse', baseURL!)
  for (const path of ['/admin/audit', '/books', '/questions']) {
    await nurse.page.goto(path)
    await expect(nurse.page).toHaveURL(/\/home$/)
  }
  await nurse.close()
})

const PATIENT = ['', '/doctors', '/appointments', '/record/overview', '/record/results', '/record/medicines', '/record/readings', '/record/vaccines', '/record/pregnancy', '/record/visits', '/record/scans', '/record/letters', '/record/about', '/bills', '/prices', '/family', '/ask', '/card', '/settings', '/which', '/share']
for (const [language, width] of [['en', 1280], ['ur', 390]] as const) test(`patient: every page opens in ${language} at ${width} px`, async ({ browser, baseURL }) => {
  test.setTimeout(150_000)
  const { page, broken, close } = await as(browser, 'patient', baseURL!, { language, width })
  for (const path of PATIENT) await test.step(path || '/my', async () => {
    await page.goto(`/my${path}`)
    await opened(page)
    expect(await sideways(page), 'nothing is wider than the screen').toBeLessThanOrEqual(0)
  })
  expect(broken).toEqual([])
  await close()
})

for (const theme of ['light', 'dark'] as const) test(`accessibility rules hold in ${theme}`, async ({ browser, baseURL }) => {
  test.setTimeout(150_000)
  const check = async (who: Role | 'patient', paths: string[]) => {
    const { page, close } = await as(browser, who, baseURL!, { theme })
    for (const path of paths) await test.step(path, async () => {
      await page.goto(path)
      await opened(page)
      const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()
      expect(violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([])
    })
    await close()
  }
  await check('patient', ['/my', '/my/doctors', '/my/record/overview', '/my/record/results', '/my/record/vaccines', '/my/record/scans', '/my/ask', '/my/card', '/my/record/readings', '/my/which', '/my/share'])
  await check('nurse', ['/round', '/board', '/vaccines', '/maternity'])
  await check('doctor', ['/repeats', '/results'])
  await check('imaging', ['/worklist'])
  await check('admin', ['/admin/voice', '/admin/audit'])
})
