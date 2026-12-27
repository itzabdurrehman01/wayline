import { defineConfig } from '@playwright/test'

// Runs against a Wayline that is already up in demo mode: docker compose up --build,
// or the three development commands. Uses the Chrome that is already installed.
export default defineConfig({
  testDir: 'tests',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  workers: 2,
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: process.env.BASE_URL ?? 'http://localhost:4000', channel: 'chrome', launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] }, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
})
