#!/usr/bin/env node
// Fail when a release tag disagrees with the package versions (deep-check #10):
// tag v1.2.0 requires 1.2.0 in the root + every workspace package.json.
// Usage: node scripts/check-version.mjs [refName]
//   refName defaults to $GITHUB_REF_NAME, then `git describe --tags --exact-match`.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function resolveTag() {
  const fromArg = (process.argv[2] ?? '').trim()
  if (fromArg) return fromArg
  const fromEnv = (process.env.GITHUB_REF_NAME ?? '').trim()
  if (fromEnv) return fromEnv
  return execFileSync('git', ['describe', '--tags', '--exact-match'], { cwd: root, encoding: 'utf8' }).trim()
}

let tag
try {
  tag = resolveTag()
} catch {
  console.error('cannot determine the tag (pass it as argv[1] or set GITHUB_REF_NAME)')
  process.exit(2)
}
if (!/^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(tag)) {
  console.error(`not a version tag: ${tag}`)
  process.exit(2)
}
const expected = tag.slice(1)

const files = [
  'package.json',
  'shared/package.json',
  'backend/package.json',
  'cli/package.json',
  'app/package.json',
  'harness/package.json',
]
const problems = []
for (const rel of files) {
  const pkg = JSON.parse(readFileSync(path.join(root, rel), 'utf8'))
  if (pkg.version !== expected) problems.push(`${rel}: ${pkg.version} (expected ${expected})`)
}
if (problems.length > 0) {
  console.error(`tag ${tag} does not match the package versions:`)
  for (const p of problems) console.error(`  - ${p}`)
  console.error('bump with: node scripts/bump-version.mjs ' + expected)
  process.exit(1)
}
console.log(`tag ${tag} matches package version ${expected} in all ${files.length} package.json files`)
