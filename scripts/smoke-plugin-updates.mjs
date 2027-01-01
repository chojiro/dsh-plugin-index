#!/usr/bin/env node
/**
 * Update every cataloged plugin from its previous Git-pinned version to its
 * latest one through the real Discover page in a disposable DSH profile.
 *
 * The caller supplies the DSH executable, its CLI entry point, and Chrome.
 * This script creates its own unique DSH_HOME under the system temp directory
 * and refuses any home inside the user's real ~/.dsh.
 */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { compareVersions } from './sync-catalog.mjs'

const scriptDirectory = dirname(fileURLToPath(import.meta.url))
const repositoryRoot = resolve(scriptDirectory, '..')
const PROFILE = 'web'

function normalizedForComparison(value) {
  const text = resolve(value)
  return process.platform === 'win32' ? text.toLowerCase() : text
}

/** Reject a DSH_HOME that could resolve to the user's real DSH home. */
export function assertIsolatedDshHome(dshHome, userHome = homedir()) {
  const home = normalizedForComparison(dshHome)
  const personal = normalizedForComparison(join(userHome, '.dsh'))
  const fromPersonal = relative(personal, home)
  if (fromPersonal === '' || (!fromPersonal.startsWith(`..${sep}`) && fromPersonal !== '..' && !isAbsolute(fromPersonal))) {
    throw new Error(`Refusing to run an update smoke against the real DSH home: ${home}`)
  }
  return resolve(dshHome)
}

function pluginTitle(plugin) {
  if (typeof plugin.title === 'string') return plugin.title
  return plugin.title?.en ?? plugin.name
}

/** Build the exact Git install spec DSH's plugin market passes to the plugin manager. */
export function gitInstallSpec(source) {
  assert.equal(source?.type, 'git', 'Update smoke tests only run against Git-pinned catalog sources')
  const repository = source.url.endsWith('.git') ? source.url : `${source.url}.git`
  return `git+${repository}#${source.commit}${source.path === undefined ? '' : `&path:/${source.path}`}`
}

function assertSameGitRepository(before, after) {
  for (const [label, version] of [['previous', before], ['latest', after]]) {
    if (version.source?.type !== 'git') {
      throw new Error(`${label} version ${version.version} is not Git-pinned; only Git catalog entries can exercise Discover Update`)
    }
    if (!/^https:\/\//.test(version.source.url) || !/^[0-9a-f]{40}$/i.test(version.source.commit)) {
      throw new Error(`${label} version ${version.version} has no valid pinned Git source`)
    }
  }
  assert.equal(before.source.url, after.source.url, 'The two tested versions must come from the same repository')
  assert.equal(before.source.path, after.source.path, 'The two tested versions must come from the same package directory')
  assert.notEqual(before.source.commit, after.source.commit, 'An update smoke needs two different pinned commits')
}

/**
 * Pick the newest two versions of every catalog plugin and return the cases
 * the browser must offer updates for. A missing second Git version is an
 * error: such a plugin has no supported Discover update path to test.
 */
export function buildUpdateCases(catalogs) {
  const cases = []
  for (const { file, index } of catalogs) {
    if (!Array.isArray(index.plugins) || index.plugins.length === 0) throw new Error(`${file} has no plugins to update-test`)
    for (const plugin of index.plugins) {
      const versions = [...plugin.versions].sort((left, right) => compareVersions(right.version, left.version))
      if (versions.length < 2) throw new Error(`${plugin.name} needs at least two catalog versions to test Discover Update`)
      const [to, from] = versions
      assertSameGitRepository(from, to)
      if (compareVersions(to.version, from.version) <= 0) throw new Error(`${plugin.name} does not have a newer catalog version`)
      cases.push({
        catalogFile: file,
        catalogTitle: typeof index.title === 'string' ? index.title : index.title.en,
        name: plugin.name,
        title: pluginTitle(plugin),
        fromVersion: from.version,
        toVersion: to.version,
        fromCommit: from.source.commit,
        toCommit: to.source.commit,
        fromSpec: gitInstallSpec(from.source),
        toSpec: gitInstallSpec(to.source),
        repository: to.source.url,
      })
    }
  }
  return cases
}

function readCatalog() {
  return ['index.json', 'fork/index.json'].map(file => ({
    file,
    index: JSON.parse(readFileSync(join(repositoryRoot, file), 'utf8')),
  }))
}

function installedVersion(dshHome, name) {
  const manifestPath = join(dshHome, 'profiles', PROFILE, 'node_modules', ...name.split('/'), 'package.json')
  return JSON.parse(readFileSync(manifestPath, 'utf8')).version
}

function installedDependency(dshHome, name) {
  const manifestPath = join(dshHome, 'profiles', PROFILE, 'package.json')
  return JSON.parse(readFileSync(manifestPath, 'utf8')).dependencies[name]
}

function assertPinnedDependency(dependency, testCase, version, commit) {
  assert.equal(typeof dependency, 'string')
  assert.match(dependency, /^(?:git\+|github:)/, `${testCase.name} is not installed from a Git source; archive or local installs need a manual uninstall and reinstall`)
  assert.ok(dependency.includes(`#${commit}`), `${testCase.name} is not pinned to ${commit}`)
  if (testCase.toSpec.includes('&path:/')) {
    assert.ok(decodeURIComponent(dependency).includes(`path:/${testCase.toSpec.split('&path:/')[1]}`), `${testCase.name} does not pin its package directory`)
  }
}

function run(command, args, { env, timeout = 240_000 } = {}) {
  const result = spawnSync(command, args, { env, encoding: 'utf8', timeout, windowsHide: true })
  if (result.error) throw result.error
  if (result.status !== 0) {
    const tail = `${result.stdout ?? ''}\n${result.stderr ?? ''}`.slice(-3000)
    throw new Error(`${command} ${args.join(' ')} failed with exit ${result.status}:\n${tail}`)
  }
  return result
}

function waitFor(check, timeoutMs, intervalMs = 500) {
  return new Promise((resolveWait, rejectWait) => {
    const started = Date.now()
    const tick = async () => {
      try {
        if (await check()) { resolveWait(); return }
      } catch (error) {
        rejectWait(error)
        return
      }
      if (Date.now() - started >= timeoutMs) {
        rejectWait(new Error(`Timed out after ${timeoutMs} ms`))
        return
      }
      setTimeout(tick, intervalMs)
    }
    void tick()
  })
}

function freePort() {
  return new Promise((resolvePort, reject) => {
    // This is a local disposable test port, not a network service.
    const probe = spawn(process.execPath, ['-e', "const n=require('node:net');const s=n.createServer();s.listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})"], { stdio: ['ignore', 'pipe', 'inherit'] })
    let text = ''
    probe.stdout.on('data', chunk => { text += chunk })
    probe.on('error', reject)
    probe.on('exit', code => code === 0 && /^\d+$/.test(text.trim()) ? resolvePort(Number(text.trim())) : reject(new Error('Could not allocate a loopback port')))
  })
}

function stopProcessTree(child) {
  if (child === undefined || child.exitCode !== null) return
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
  } else {
    child.kill('SIGTERM')
  }
}

/** Remove the disposable root after Windows releases process and browser handles. */
export function removeSmokeRoot(root) {
  rmSync(root, { recursive: true, force: true, maxRetries: 50, retryDelay: 200 })
}

async function dismissDialogs(page) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    if (await page.locator('[role=dialog]').count() === 0) return
    const continueButton = page.getByRole('button', { name: 'Continue', exact: true })
    if (await continueButton.count() > 0 && await continueButton.isVisible()) {
      await continueButton.click()
      await page.waitForTimeout(700)
      continue
    }
    await page.keyboard.press('Escape')
    await page.waitForTimeout(500)
  }
}

async function visibleCatalogTitle(page, titles) {
  for (const title of titles) {
    const locator = page.getByText(title, { exact: true })
    if (await locator.count() > 0 && await locator.first().isVisible()) return title
  }
  return undefined
}

async function updateThroughDiscover(page, url, testCase, allTitles, artifactDirectory, index) {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await page.getByRole('button', { name: /^Plugins$/ }).waitFor({ state: 'visible', timeout: 60_000 })
  await page.waitForTimeout(1500)
  await dismissDialogs(page)
  await page.getByRole('button', { name: /^Plugins$/ }).click()
  await page.getByText('Discover', { exact: true }).click()

  await waitFor(async () => (await visibleCatalogTitle(page, allTitles)) !== undefined, 60_000)
  let current = await visibleCatalogTitle(page, allTitles)
  if (current !== testCase.catalogTitle) {
    await page.getByText(current, { exact: true }).first().click()
    await page.getByRole('menuitem', { name: testCase.catalogTitle, exact: true }).click()
    current = testCase.catalogTitle
    await page.getByText(current, { exact: true }).first().waitFor({ state: 'visible', timeout: 30_000 })
  }

  const updateButton = page.getByRole('button', { name: `Update ${testCase.title} to ${testCase.toVersion}`, exact: true })
  await updateButton.waitFor({ state: 'visible', timeout: 60_000 })
  await updateButton.click()
  const dialog = page.getByRole('dialog')
  await dialog.waitFor({ state: 'visible', timeout: 10_000 })
  const dialogText = await dialog.innerText()
  assert.ok(dialogText.includes(testCase.fromVersion), `${testCase.name}: confirmation lacks installed version ${testCase.fromVersion}`)
  assert.ok(dialogText.includes(testCase.toVersion), `${testCase.name}: confirmation lacks target version ${testCase.toVersion}`)
  assert.ok(dialogText.includes(new URL(testCase.repository).host), `${testCase.name}: confirmation does not name its Git source`)
  await dialog.getByRole('button', { name: 'Update', exact: true }).click()

  let succeeded = false
  const deadline = Date.now() + 150_000
  while (Date.now() < deadline) {
    await page.waitForTimeout(1000)
    const body = await page.locator('body').innerText()
    if (body.includes(`Updated to ${testCase.toVersion}`)) { succeeded = true; break }
    if (body.includes('Could not update to') || body.includes('Update failed') || body.includes('Cannot update to')) {
      throw new Error(`${testCase.name}: Discover reported an update failure:\n${body.slice(-2500)}`)
    }
  }
  if (!succeeded) throw new Error(`${testCase.name}: Discover did not report a successful update in time`)
  if (artifactDirectory !== undefined) {
    mkdirSync(artifactDirectory, { recursive: true })
    await page.screenshot({ path: join(artifactDirectory, `update-${index}-${testCase.name.replaceAll('/', '-')}.png`) })
  }
}

async function main() {
  const exe = process.env.DSH_SMOKE_EXE
  const bin = process.env.DSH_SMOKE_BIN
  const chrome = process.env.DSH_SMOKE_CHROME_PATH
  if (!exe || !existsSync(exe)) throw new Error('DSH_SMOKE_EXE must name the installed DSH executable')
  if (!bin) throw new Error('DSH_SMOKE_BIN must name the DSH CLI entry point inside the installation')
  if (!chrome || !existsSync(chrome)) throw new Error('DSH_SMOKE_CHROME_PATH must name Chrome')

  const cases = buildUpdateCases(readCatalog())
  const titles = [...new Set(['DSH optional plugins', 'DSH A11y plugins', ...cases.map(testCase => testCase.catalogTitle)])]
  const root = mkdtempSync(join(tmpdir(), 'dsh-plugin-update-smoke-'))
  const dshHome = assertIsolatedDshHome(join(root, 'dsh-home'))
  const codexHome = join(root, 'codex-home')
  mkdirSync(dshHome, { recursive: true })
  mkdirSync(codexHome, { recursive: true })
  const artifactDirectory = process.env.DSH_SMOKE_ARTIFACTS
  const logs = []
  let host
  let browser
  try {
    const env = {
      ...process.env,
      DSH_HOME: dshHome,
      CODEX_HOME: codexHome,
      AGENT_INTEROP_CONFIG: join(dshHome, 'interop', 'config.json'),
      ELECTRON_RUN_AS_NODE: '1',
    }
    delete env.DSH_PROFILE
    delete env.DSH_PROFILE_DIR

    for (const testCase of cases) {
      const result = run(exe, [bin, 'plugin', '--profile', PROFILE, 'add', testCase.fromSpec], { env })
      logs.push(`installed ${testCase.name} ${testCase.fromVersion}: ${result.stdout?.trim().slice(-1000) ?? ''}`)
      assert.equal(installedVersion(dshHome, testCase.name), testCase.fromVersion)
      assertPinnedDependency(installedDependency(dshHome, testCase.name), testCase, testCase.fromVersion, testCase.fromCommit)
    }

    const port = await freePort()
    host = spawn(exe, [bin, 'web', '--no-open', '--port', String(port)], {
      cwd: root,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let stdout = ''
    let stderr = ''
    host.stdout.on('data', chunk => { stdout += chunk })
    host.stderr.on('data', chunk => { stderr += chunk })
    const expectedUrl = new RegExp(`http://127\\.0\\.0\\.1:${port}/\\?token=[A-Za-z0-9_-]+`)
    let url
    await waitFor(() => {
      if (host.exitCode !== null) throw new Error(`Disposable DSH host exited early with ${host.exitCode}: ${(stderr || stdout).slice(-2000)}`)
      url = stdout.match(expectedUrl)?.[0]
      return url !== undefined
    }, 120_000)
    const safeLogs = `${stdout}\n${stderr}`.replace(/token=[A-Za-z0-9_-]+/g, 'token=<redacted>')

    browser = await chromium.launchPersistentContext(join(root, 'browser'), {
      headless: true,
      executablePath: chrome,
      viewport: { width: 1440, height: 1100 },
    })
    const page = browser.pages()[0] ?? await browser.newPage()
    const pageErrors = []
    page.on('pageerror', error => pageErrors.push(error.message))

    for (const [index, testCase] of cases.entries()) {
      await updateThroughDiscover(page, url, testCase, titles, artifactDirectory, index)
      assert.equal(installedVersion(dshHome, testCase.name), testCase.toVersion)
      assertPinnedDependency(installedDependency(dshHome, testCase.name), testCase, testCase.toVersion, testCase.toCommit)
      logs.push(`updated ${testCase.name} ${testCase.fromVersion} -> ${testCase.toVersion}`)
    }
    assert.deepEqual(pageErrors, [], `Page errors during update smoke: ${pageErrors.join(' | ')}`)
    for (const line of logs) console.log(line)
    console.log(`Verified ${cases.length} Discover updates on a disposable DSH profile: ${cases.map(testCase => testCase.name).join(', ')}`)
    if (stderr.trim() !== '') console.error(safeLogs.slice(-1000))
  } catch (error) {
    if (browser !== undefined) {
      try {
        const page = browser.pages()[0]
        if (page !== undefined && artifactDirectory !== undefined) {
          mkdirSync(artifactDirectory, { recursive: true })
          await page.screenshot({ path: join(artifactDirectory, 'update-smoke-failure.png'), fullPage: true })
          writeFileSync(join(artifactDirectory, 'update-smoke-failure.txt'), logs.join('\n'))
        }
      } catch { /* The original failure is the useful diagnostic. */ }
    }
    throw error
  } finally {
    if (browser !== undefined) await browser.close()
    stopProcessTree(host)
    if (process.env.DSH_UPDATE_SMOKE_KEEP !== '1') removeSmokeRoot(root)
    else console.log(`Kept disposable update smoke root: ${root}`)
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}
