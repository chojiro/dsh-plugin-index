import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'node:test'
import { compareVersions, syncCatalog } from './sync-catalog.mjs'

const roots = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'dsh-catalog-sync-'))
  roots.push(root)
  const repo = join(root, 'plugin')
  mkdirSync(join(repo, 'packages', 'demo'), { recursive: true })
  execFileSync('git', ['init', '--initial-branch=main'], { cwd: repo })
  execFileSync('git', ['config', 'user.name', 'Fixture'], { cwd: repo })
  execFileSync('git', ['config', 'user.email', 'fixture@example.invalid'], { cwd: repo })
  const indexPath = join(root, 'index.json')
  writeFileSync(indexPath, JSON.stringify({
    format: 1,
    title: { en: 'Fixture' },
    plugins: [{
      name: '@example/demo',
      repository: { url: 'https://github.com/example/demo', directory: 'packages/demo' },
      versions: [{ version: '1.0.0', publishTimestamp: 1, source: { type: 'git', url: 'https://github.com/example/demo', commit: 'a'.repeat(40), path: 'packages/demo' } }],
    }],
  }, null, 2) + '\n')
  const manifest = join(repo, 'packages', 'demo', 'package.json')
  const setVersion = version => writeFileSync(manifest, JSON.stringify({
    name: '@example/demo', version, dsh: { bundle: { patch: './cordis.patch.yml' } }, engines: { dsh: '>=0.3.0' },
  }))
  const commit = message => {
    execFileSync('git', ['add', '.'], { cwd: repo })
    execFileSync('git', ['commit', '-m', message], { cwd: repo })
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim()
  }
  return { root, repo, indexPath, setVersion, commit }
}

test('adds a new version at its commit and keeps older versions', () => {
  const f = fixture()
  f.setVersion('1.0.1')
  const commit = f.commit('1.0.1')
  assert.equal(syncCatalog({ repo: f.repo, pkg: 'packages/demo', index: f.indexPath }).changed, true)
  const index = JSON.parse(readFileSync(f.indexPath, 'utf8'))
  assert.deepEqual(index.plugins[0].versions.map(entry => entry.version), ['1.0.1', '1.0.0'])
  assert.equal(index.plugins[0].versions[0].source.commit, commit)
  assert.equal(syncCatalog({ repo: f.repo, pkg: 'packages/demo', index: f.indexPath }).changed, false)
  assert.equal(JSON.parse(readFileSync(f.indexPath, 'utf8')).plugins[0].versions.length, 2)
})

test('keeps an existing version pinned to its original commit', () => {
  const f = fixture()
  f.setVersion('1.0.0')
  f.commit('new code under old version')
  const before = readFileSync(f.indexPath, 'utf8')
  assert.equal(syncCatalog({ repo: f.repo, pkg: 'packages/demo', index: f.indexPath }).reason, 'version-pinned')
  assert.equal(readFileSync(f.indexPath, 'utf8'), before)
})

test('rejects a non-Git catalog version so DSH can still offer updates', () => {
  const f = fixture()
  const index = JSON.parse(readFileSync(f.indexPath, 'utf8'))
  index.plugins[0].versions.push({
    version: '0.9.0', publishTimestamp: 1,
    source: { type: 'archive', url: 'https://example.invalid/demo.tgz', sizeBytes: 1, sha256: '0'.repeat(64) },
  })
  writeFileSync(f.indexPath, JSON.stringify(index, null, 2) + '\n')
  f.setVersion('1.0.1')
  f.commit('1.0.1')
  assert.throws(
    () => syncCatalog({ repo: f.repo, pkg: 'packages/demo', index: f.indexPath }),
    /non-Git catalog versions/,
  )
})

test('compares release and prerelease versions', () => {
  assert.ok(compareVersions('1.1.0', '1.0.9') > 0)
  assert.ok(compareVersions('1.0.1', '1.0.1-rc.1') > 0)
  assert.ok(compareVersions('1.0.1-rc.2', '1.0.1-rc.1') > 0)
  assert.equal(compareVersions('1.0.1+build.1', '1.0.1+build.2'), 0)
})
