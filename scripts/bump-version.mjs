#!/usr/bin/env node
// Set the release version across the root + all workspace package.json files.
// Usage: node scripts/bump-version.mjs 1.3.0   (or `pnpm run version:bump -- 1.3.0`)
//
// Run this on main BEFORE generating the changelog section and cutting the
// release branch (docs/RELEASE-FLOW.md). CI's `version` job verifies that a
// v* tag matches these package.json versions (scripts/check-version.mjs), and
// the CLI derives --version from cli/package.json at runtime.
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const version = (process.argv[2] ?? '').trim()
if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
  console.error('usage: node scripts/bump-version.mjs <semver>   e.g. 1.3.0')
  process.exit(2)
}

const files = [
  'package.json',
  'shared/package.json',
  'backend/package.json',
  'cli/package.json',
  'app/package.json',
  'harness/package.json',
]

for (const rel of files) {
  const abs = path.join(root, rel)
  const text = readFileSync(abs, 'utf8')
  if (!/"version"\s*:\s*"[^"]+"/.test(text)) {
    console.error(`${rel}: no top-level "version" field`)
    process.exit(1)
  }
  writeFileSync(abs, text.replace(/("version"\s*:\s*")[^"]+(")/, `$1${version}$2`))
  console.log(`${rel}: ${version}`)
}
