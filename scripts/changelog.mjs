#!/usr/bin/env node
// Changelog section generator for GitLab-flow releases (docs/RELEASE-FLOW.md).
// Usage: node scripts/changelog.mjs <from-ref> <to-ref> [--date YYYY-MM-DD]
// Parses Conventional Commit subjects between two refs and prints a Keep a
// Changelog-style markdown section. Commit types map: feat->Added,
// fix->Fixed, perf/refactor/style->Changed, everything else -> Internal.
import { execFileSync } from 'node:child_process'

const args = process.argv.slice(2)
const dateIdx = args.indexOf('--date')
const date = dateIdx >= 0 ? args.splice(dateIdx, 2)[1] : new Date().toISOString().slice(0, 10)
const [from, to] = args
if (!from || !to) {
  console.error('usage: changelog.mjs <from-ref> <to-ref> [--date YYYY-MM-DD]')
  process.exit(1)
}

const out = execFileSync(
  'git',
  ['log', '--no-merges', '--reverse', '--format=%s', `${from}..${to}`],
  { encoding: 'utf8' },
)

const groups = { Added: [], Fixed: [], Changed: [], Internal: [] }
const TYPE = { feat: 'Added', fix: 'Fixed', perf: 'Changed', refactor: 'Changed', style: 'Changed' }
for (const subject of out.split('\n').filter(Boolean)) {
  const m = /^(\w+)(\([^)]*\))?(!)?:\s*(.+)$/.exec(subject)
  if (!m) {
    groups.Internal.push(subject)
    continue
  }
  const [, type, scope, bang, desc] = m
  const entry = scope ? `**${scope}**: ${desc}` : desc
  const label = TYPE[type] ?? 'Internal'
  groups[label].push((bang ? 'BREAKING — ' : '') + entry)
}

const version = (process.env.MC_RELEASE_VERSION ?? 'Unreleased').trim()
const lines = [`## ${version} — ${date}`]
for (const [name, items] of Object.entries(groups)) {
  if (!items.length) continue
  lines.push('', `### ${name}`, ...items.map((i) => `- ${i}`))
}
console.log(lines.join('\n'))
