import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { assertIsolatedDshHome, buildUpdateCases, gitInstallSpec, removeSmokeRoot } from './smoke-plugin-updates.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

function catalog(file) {
  return { file, index: JSON.parse(readFileSync(join(root, file), 'utf8')) }
}

function version(version, commit = 'a'.repeat(40), type = 'git') {
  return {
    version,
    source: type === 'git'
      ? { type, url: 'https://github.com/example/demo', commit, path: 'packages/demo' }
      : { type, url: 'https://example.invalid/demo.tgz', sizeBytes: 1, sha256: '0'.repeat(64) },
  }
}

function document(versions) {
  return { file: 'index.json', index: { title: { en: 'Fixture' }, plugins: [{ name: '@example/demo', title: { en: 'Demo' }, versions }] } }
}

test('every catalogued plugin has a Git-pinned update case from its previous version to its latest', () => {
  const catalogs = [catalog('index.json'), catalog('fork/index.json')]
  const cases = buildUpdateCases(catalogs)
  const listed = catalogs.flatMap(({ index }) => index.plugins.map(plugin => plugin.name)).sort()
  assert.deepEqual(cases.map(entry => entry.name).sort(), listed)
  for (const entry of cases) {
    assert.equal(entry.catalogFile.endsWith('index.json'), true)
    assert.match(entry.fromSpec, /^git\+https:\/\/github\.com\/[^#]+#[0-9a-f]{40}&path:\/packages\//)
    assert.match(entry.toSpec, /^git\+https:\/\/github\.com\/[^#]+#[0-9a-f]{40}&path:\/packages\//)
    assert.notEqual(entry.fromVersion, entry.toVersion)
    assert.notEqual(entry.fromCommit, entry.toCommit)
  }
  assert.ok(cases.length >= 2)
})

test('the tested source pair rejects archive entries, one-version plugins, and cross-repository updates', () => {
  assert.throws(() => buildUpdateCases([document([version('2.0.0'), version('1.0.0', 'a'.repeat(40), 'archive')])]), /not Git-pinned/)
  assert.throws(() => buildUpdateCases([document([version('2.0.0')])]), /at least two catalog versions/)
  const other = version('2.0.0')
  other.source.url = 'https://github.com/example/other'
  assert.throws(() => buildUpdateCases([document([other, version('1.0.0')])]), /same repository/)
})

test('package installation specs keep the commit and package path explicit', () => {
  assert.equal(
    gitInstallSpec({ type: 'git', url: 'https://github.com/example/demo', commit: 'b'.repeat(40), path: 'packages/demo' }),
    `git+https://github.com/example/demo.git#${'b'.repeat(40)}&path:/packages/demo`,
  )
  assert.throws(() => gitInstallSpec({ type: 'archive', url: 'https://example.invalid/demo.tgz' }), /Git-pinned/)
})

test('the update smoke refuses the real DSH home and allows its isolated temp home', () => {
  const real = join(homedir(), '.dsh')
  assert.throws(() => assertIsolatedDshHome(real), /real DSH home/)
  assert.throws(() => assertIsolatedDshHome(join(real, 'nested-home')), /real DSH home/)
  assert.equal(assertIsolatedDshHome(join(process.cwd(), '.tmp-test-home', 'dsh-home')), resolve(process.cwd(), '.tmp-test-home', 'dsh-home'))
})

test('cleanup waits for a Windows process to release the disposable root as its cwd', { skip: process.platform !== 'win32' }, async () => {
  const smokeRoot = mkdtempSync(join(tmpdir(), 'dsh-plugin-update-smoke-cleanup-'))
  const holder = spawn(process.execPath, ['-e', 'process.stdout.write(process.cwd());setTimeout(() => {}, 1000)'], {
    cwd: smokeRoot,
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  await new Promise((resolveSpawn, rejectSpawn) => {
    holder.once('spawn', resolveSpawn)
    holder.once('error', rejectSpawn)
  })
  const ready = await new Promise((resolveReady, rejectReady) => {
    holder.stdout.once('data', chunk => resolveReady(chunk.toString()))
    holder.once('error', rejectReady)
  })
  assert.equal(resolve(ready).toLowerCase(), resolve(smokeRoot).toLowerCase())
  try {
    removeSmokeRoot(smokeRoot)
    assert.equal(existsSync(smokeRoot), false)
  } finally {
    holder.kill()
    if (holder.exitCode === null) await new Promise(resolveExit => holder.once('exit', resolveExit))
  }
})
