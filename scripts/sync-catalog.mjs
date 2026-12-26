#!/usr/bin/env node
/** Add a tested plugin commit as a new immutable catalog version. */
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

function option(args, name) {
  const index = args.indexOf(name)
  if (index === -1 || args[index + 1] === undefined) throw new Error(`${name} needs a value`)
  return args[index + 1]
}

function git(repo, args) {
  return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim()
}

/** Compare the SemVer forms accepted by the catalog. */
export function compareVersions(left, right) {
  const parse = value => {
    const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/u.exec(value)
    if (match === null) throw new Error(`Invalid plugin version: ${value}`)
    return { core: match.slice(1, 4).map(Number), prerelease: match[4]?.split('.') ?? [] }
  }
  const a = parse(left)
  const b = parse(right)
  for (let index = 0; index < 3; index += 1) {
    if (a.core[index] !== b.core[index]) return a.core[index] - b.core[index]
  }
  if (a.prerelease.length === 0 || b.prerelease.length === 0) return a.prerelease.length === b.prerelease.length ? 0 : a.prerelease.length === 0 ? 1 : -1
  for (let index = 0; index < Math.max(a.prerelease.length, b.prerelease.length); index += 1) {
    const x = a.prerelease[index]
    const y = b.prerelease[index]
    if (x === undefined) return -1
    if (y === undefined) return 1
    if (x === y) continue
    const xn = /^\d+$/u.test(x)
    const yn = /^\d+$/u.test(y)
    if (xn && yn) return Number(x) - Number(y)
    if (xn !== yn) return xn ? -1 : 1
    return x.localeCompare(y)
  }
  return 0
}

/**
 * Update one catalog entry from a checked-out plugin repository.
 * Existing versions are immutable: a changed commit must ship under a new version.
 */
export function syncCatalog({ repo, pkg, index: indexPath }) {
  const manifestPath = resolve(repo, pkg, 'package.json')
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  if (manifest.private === true || manifest.dsh?.bundle?.patch === undefined) {
    throw new Error(`${manifestPath} is not a publishable DSH bundle`)
  }
  if (typeof manifest.version !== 'string' || manifest.version === '') throw new Error('The bundle has no version')
  if (typeof manifest.name !== 'string' || manifest.name === '') throw new Error('The bundle has no name')

  const commit = git(repo, ['rev-parse', 'HEAD'])
  const publishTimestamp = Number(git(repo, ['show', '-s', '--format=%ct', 'HEAD']))
  const index = JSON.parse(readFileSync(indexPath, 'utf8'))
  const plugin = index.plugins.find(entry => entry.name === manifest.name)
  if (plugin === undefined) throw new Error(`No index entry found for ${manifest.name}`)
  if (plugin.repository?.directory !== pkg) {
    throw new Error(`Unexpected index repository directory for ${manifest.name}`)
  }
  const unpinned = plugin.versions.filter(entry => entry.source?.type !== 'git')
  if (unpinned.length > 0) {
    throw new Error(`${manifest.name} lists non-Git catalog versions (${unpinned.map(entry => entry.version).join(', ')}); pin every published version to its Git commit so DSH can offer Discover updates`)
  }

  const current = plugin.versions.find(entry => entry.version === manifest.version)
  if (current !== undefined) {
    if (current.source.commit === commit) {
      return { changed: false, name: manifest.name, version: manifest.version, commit }
    }
    console.warn(`${manifest.name} ${manifest.version} is already published at ${current.source.commit}; bump its version to publish ${commit}`)
    return { changed: false, reason: 'version-pinned', name: manifest.name, version: manifest.version, commit }
  }
  const latest = [...plugin.versions].sort((left, right) => compareVersions(right.version, left.version))[0]
  if (latest !== undefined && compareVersions(manifest.version, latest.version) <= 0) {
    throw new Error(`${manifest.name} ${manifest.version} is not newer than the latest published ${latest.version}`)
  }

  const engines = typeof manifest.engines?.dsh === 'string' ? { dsh: manifest.engines.dsh } : undefined
  plugin.versions.unshift({
    version: manifest.version,
    publishTimestamp,
    source: {
      type: 'git',
      url: plugin.repository.url,
      commit,
      path: pkg,
    },
    ...(engines === undefined ? {} : { engines }),
  })
  writeFileSync(indexPath, `${JSON.stringify(index, null, 2)}\n`)
  console.log(`Added ${manifest.name} ${manifest.version} at ${commit}`)
  return { changed: true, name: manifest.name, version: manifest.version, commit }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2)
  if (args.includes('--help')) {
    console.log('Usage: node scripts/sync-catalog.mjs --repo <checkout> --package <relative package path> --index <catalog JSON>')
    process.exit(0)
  }
  syncCatalog({
    repo: resolve(option(args, '--repo')),
    pkg: option(args, '--package'),
    index: resolve(option(args, '--index')),
  })
}
