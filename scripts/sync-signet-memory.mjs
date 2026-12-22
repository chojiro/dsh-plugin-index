#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

function option(args, name, fallback) {
  const index = args.indexOf(name)
  if (index === -1) return fallback
  if (args[index + 1] === undefined) throw new Error(`${name} needs a value`)
  return args[index + 1]
}

function git(repo, args) {
  return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim()
}

const args = process.argv.slice(2)
if (args.includes('--help')) {
  console.log('Usage: node scripts/sync-signet-memory.mjs --repo <dsh-signet-memory checkout> [--index <index.json>]')
  process.exit(0)
}

const repo = resolve(option(args, '--repo', '../dsh-signet-memory'))
const indexPath = resolve(option(args, '--index', 'index.json'))
const packagePath = resolve(repo, 'packages/signet-memory/package.json')
const manifest = JSON.parse(readFileSync(packagePath, 'utf8'))
if (manifest.private === true || manifest.dsh?.bundle?.patch === undefined) {
  throw new Error(`${packagePath} is not a publishable DSH bundle`)
}
if (typeof manifest.version !== 'string' || manifest.version === '') throw new Error('The bundle has no version')

const commit = git(repo, ['rev-parse', 'HEAD'])
const publishTimestamp = Number(git(repo, ['show', '-s', '--format=%ct', 'HEAD']))
const index = JSON.parse(readFileSync(indexPath, 'utf8'))
const plugin = index.plugins.find(entry => entry.name === manifest.name)
if (plugin === undefined) throw new Error(`No index entry found for ${manifest.name}`)
if (plugin.repository?.directory !== 'packages/signet-memory') {
  throw new Error(`Unexpected index repository directory for ${manifest.name}`)
}

const source = {
  type: 'git',
  url: plugin.repository.url,
  commit,
  path: plugin.repository.directory,
}
const engines = typeof manifest.engines?.dsh === 'string' ? { dsh: manifest.engines.dsh } : undefined
const current = plugin.versions.find(entry => entry.version === manifest.version)
if (current !== undefined) {
  current.source = source
  current.publishTimestamp = publishTimestamp
  if (engines === undefined) delete current.engines
  else current.engines = engines
} else {
  plugin.versions.unshift({
    version: manifest.version,
    publishTimestamp,
    source,
    ...(engines === undefined ? {} : { engines }),
  })
}

const next = `${JSON.stringify(index, null, 2)}\n`
const previous = readFileSync(indexPath, 'utf8')
if (next === previous) {
  console.log(`${manifest.name} ${manifest.version} is already current at ${commit}`)
} else {
  writeFileSync(indexPath, next)
  console.log(`Updated ${manifest.name} ${manifest.version} to ${commit}`)
}
