import { expect, request, type Browser, type Page } from '@playwright/test'
import { logins } from '../logins.ts'

export type Role = 'reception' | 'nurse' | 'doctor' | 'emergency' | 'lab' | 'imaging' | 'pharmacy' | 'cashier' | 'support' | 'admin'
const tokens = new Map<string, Promise<string>>()

/** The email and password for a test to log in with. Every patient is a new one, with a past. */
export const credentials = async (role: Role | 'patient') => role === 'patient' ? await logins('patient') as { email: string; password: string } : { email: `${role}@demo.test`, password: process.env.STAFF_PASSWORD! }
/** Staff share one login per run. */
async function login(role: Role | 'patient', baseURL: string) {
  const get = async () => {
    const api = await request.newContext({ baseURL })
    const res = await api.post('/api/auth/login', { data: await credentials(role) })
    expect(res.ok(), `${role} can log in`).toBeTruthy()
    const { token } = await res.json()
    await api.dispose()
    return token as string
  }
  if (role === 'patient') return get()
  if (!tokens.has(role)) tokens.set(role, get())
  return tokens.get(role)!
}

/** A separate browser for one person, which fails the test if its page breaks. */
export async function as(browser: Browser, role: Role | 'patient', baseURL: string, options: { width?: number; language?: 'en' | 'ur'; theme?: 'light' | 'dark'; staffLanguage?: 'en' | 'ur' } = {}) {
  const token = await login(role, baseURL)
  const context = await browser.newContext({ baseURL, viewport: { width: options.width ?? 1280, height: 900 } })
  await context.addInitScript(([key, value, language, theme, staff]) => {
    if (localStorage.getItem('wayline.ready')) return
    localStorage.setItem('wayline.ready', '1'); localStorage.setItem(key, value); localStorage.setItem('wayline.app.language', language); localStorage.setItem('wayline.theme', theme); localStorage.setItem('wayline.staff.language', staff)
  }, [role === 'patient' ? 'wayline.patient-token' : 'wayline.token', token, options.language ?? 'en', options.theme ?? 'light', options.staffLanguage ?? 'en'])
  const page = await context.newPage()
  const broken: string[] = []
  page.on('pageerror', (e) => broken.push(e.message))
  return { page, broken, close: () => context.close() }
}

export async function opened(page: Page) {
  await expect(page.locator('main h1').first()).toBeVisible()
  await expect(page.locator('main').getByText('Loading…', { exact: true })).toHaveCount(0)
}
export const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
