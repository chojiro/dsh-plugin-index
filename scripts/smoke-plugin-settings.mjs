/**
 * Smoke-test the real DSH plugin settings pages for the catalog's plugins.
 *
 * The caller launches a disposable DSH host whose profile has both plugins
 * installed, then passes its authenticated URL in DSH_SMOKE_URL. The test
 * fails if the Signet memory options stop rendering or the workspace-history
 * settings page stops loading.
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

const url = process.env.DSH_SMOKE_URL
if (!url) throw new Error('DSH_SMOKE_URL is required')
const executablePath = process.env.DSH_SMOKE_CHROME_PATH
if (!executablePath) throw new Error('DSH_SMOKE_CHROME_PATH is required')
const profileDir = process.env.DSH_SMOKE_BROWSER_PROFILE
if (!profileDir) throw new Error('DSH_SMOKE_BROWSER_PROFILE is required')
const artifactDir = process.env.DSH_SMOKE_ARTIFACTS
if (!artifactDir) throw new Error('DSH_SMOKE_ARTIFACTS is required')
mkdirSync(profileDir, { recursive: true })
mkdirSync(artifactDir, { recursive: true })

const browser = await chromium.launchPersistentContext(profileDir, {
  headless: true,
  executablePath,
  viewport: { width: 1440, height: 1000 },
})
const pageErrors = []
let page
try {
  page = browser.pages()[0] ?? await browser.newPage()
  page.on('pageerror', error => pageErrors.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error') console.error('DSH console error:', message.text().slice(0, 400))
  })

  /** Acknowledge the preview notice or close a startup dialog. */
  async function dismissDialogs() {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      if (await page.locator('[role=dialog]').count() === 0) return
      const continueButton = page.getByRole('button', { name: 'Continue', exact: true })
      if (await continueButton.count() > 0 && await continueButton.isVisible()) {
        await continueButton.click()
        await page.waitForTimeout(1000)
        continue
      }
      await page.keyboard.press('Escape')
      await page.waitForTimeout(500)
    }
  }

  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await page.waitForTimeout(2500)
  await dismissDialogs()
  await page.getByRole('button', { name: /^Plugins$/ }).click()
  await page.waitForTimeout(1500)
  await dismissDialogs()
  await page.getByText('My plugins', { exact: true }).click()
  await page.waitForTimeout(700)
  await page.getByText('Shared memory (Signet)', { exact: true }).first().click()
  await page.waitForTimeout(1500)

  const signetRows = page.locator('button').filter({ hasText: /^Shared memory \(Signet\)$/ })
  if (await signetRows.count() < 1) throw new Error('Signet row button was not found')
  await signetRows.last().click()
  await page.getByText('Memory options', { exact: true }).waitFor({ state: 'visible', timeout: 15_000 })
  await page.getByText('Automatically recall memories on new user turns', { exact: true }).waitFor({ state: 'visible', timeout: 15_000 })
  await page.getByRole('button', { name: 'Save settings', exact: true }).waitFor({ state: 'visible', timeout: 15_000 })
  await page.screenshot({ path: join(artifactDir, 'signet-settings.png') })
  console.log('Verified Signet memory options render on DSH 1.0.2.')

  await page.getByText('Agent workspace history', { exact: true }).first().click()
  await page.waitForTimeout(1500)
  const historyRows = page.locator('button').filter({ hasText: /^Agent workspace history$/ })
  if (await historyRows.count() < 1) throw new Error('Workspace-history row button was not found')
  await historyRows.last().click()
  await page.getByText('Set up Codex history', { exact: true }).waitFor({ state: 'visible', timeout: 15_000 })
  const historyText = await page.locator('body').innerText()
  if (historyText.includes('Could not load AgentInterop settings')) throw new Error('Workspace-history settings failed to load')
  await page.screenshot({ path: join(artifactDir, 'workspace-history-settings.png') })
  console.log('Verified workspace-history settings render on DSH 1.0.2.')

  await page.waitForTimeout(500)
  if (pageErrors.length > 0) throw new Error(`Page errors: ${pageErrors.join(' | ')}`)
} catch (error) {
  if (page !== undefined) {
    try { await page.screenshot({ path: join(artifactDir, 'failure.png'), fullPage: true }) } catch { /* best effort */ }
    try { console.error('Failure page text:', (await page.locator('body').innerText()).slice(-3000)) } catch { /* best effort */ }
  }
  throw error
} finally {
  await browser.close()
}
