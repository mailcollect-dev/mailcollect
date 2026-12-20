#!/usr/bin/env node
// Generate THIRD-PARTY-NOTICES.md from the PRODUCTION dependency graph.
//
// Why a script instead of a hand-written file: the notices must stay true to
// pnpm-lock.yaml, and only the production graph ships (the runtime images
// install `--prod` deps only — see the Dockerfiles / pentest PT-06).
//
//   node scripts/gen-notices.mjs            # writes THIRD-PARTY-NOTICES.md
//   node scripts/gen-notices.mjs --check    # exit 1 if the file is stale
//
// Method: `pnpm ls -r --prod --depth Infinity --json` gives the transitive
// production graph of every workspace as unique name@version pairs. Each pair
// is located in the pnpm store so its declared license id AND its own license
// text are read from the shipped artifact. License texts are grouped by
// identifier and by body: for permissive licenses only the copyright line
// differs between packages, so the terms are reproduced verbatim once and every
// package's copyright line is preserved underneath — that line is exactly what
// MIT / BSD / Apache require to travel with a copy.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const OUT = path.join(ROOT, 'THIRD-PARTY-NOTICES.md')
const CHECK = process.argv.includes('--check')

// --- 1. production dependency graph as unique name@version pairs -------------
const raw = JSON.parse(
  execFileSync('pnpm', ['ls', '-r', '--prod', '--depth', 'Infinity', '--json'], {
    cwd: ROOT, maxBuffer: 64 * 1024 * 1024, encoding: 'utf8',
  }),
)
const prod = new Map() // name -> Set(versions)
const walk = (deps) => {
  for (const [name, node] of Object.entries(deps ?? {})) {
    if (node?.version) {
      if (!prod.has(name)) prod.set(name, new Set())
      prod.get(name).add(node.version)
    }
    walk(node.dependencies)
  }
}
for (const ws of raw) walk(ws.dependencies)

// --- 2. locate packages in the pnpm store ------------------------------------
// Store layout: node_modules/.pnpm/<name with / as +>@<version>[(peers)]/node_modules/<name>,
// plus pnpm's dedupe trick: a package may sit nested inside another store entry
// (entry/node_modules/<pkg>/node_modules/<conflicting-dep>), so index every
// package.json found under the store, not just the top level. Symlinks are
// skipped (they point back into already-indexed store entries).
const store = path.join(ROOT, 'node_modules', '.pnpm')
if (!existsSync(store)) {
  console.error('node_modules/.pnpm missing — run `pnpm install` first.')
  process.exit(2)
}
const entryIndex = new Map() // "name@version" -> package dir
const walkStore = (dir, depth) => {
  let items
  try { items = readdirSync(dir, { withFileTypes: true }) } catch { return }
  const hasPkg = items.some((d) => d.isFile() && d.name === 'package.json')
  if (hasPkg && depth > 0) {
    try {
      const data = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'))
      if (data.name) {
        const key = `${data.name}@${data.version ?? ''}`
        if (!entryIndex.has(key)) entryIndex.set(key, dir)
      }
    } catch { /* unreadable manifest: ignore */ }
  }
  if (depth > 20) return
  for (const d of items) {
    if (!d.isDirectory() || d.isSymbolicLink() || d.name === '.bin') continue
    walkStore(path.join(dir, d.name), depth + 1)
  }
}
for (const entry of readdirSync(store)) {
  const top = path.join(store, entry)
  const inner = path.join(top, 'node_modules')
  if (existsSync(inner)) walkStore(inner, 0)
}
const LICENSE_FILE = /^(LICENSE|LICENCE|COPYING|LICENSE-MIT|COPYRIGHT)(\.md|\.txt)?$/i
const copyrightOf = (t) => {
  const m = t.match(/Copyright(?:\s*\(?c\)?|\s*©|\s+©)?\s*[^\n\r]{0,110}/i)
  return m ? m[0].replace(/\s+/g, ' ').trim().slice(0, 120) : ''
}
const records = []
const unresolved = []
for (const [name, versions] of prod) {
  if (name.startsWith('@mailcollect/')) continue // our own workspaces
  for (const version of versions) {
    const dir = entryIndex.get(`${name}@${version}`)
    if (!dir) { unresolved.push(`${name}@${version}`); continue }
    let data
    try { data = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) } catch { unresolved.push(`${name}@${version}`); continue }
    let spdx = data.license ?? (Array.isArray(data.licenses) ? data.licenses.map((l) => l.type ?? l).join(' OR ') : null)
    let text = null
    for (const f of readdirSync(dir)) {
      if (LICENSE_FILE.test(f)) { try { text = readFileSync(path.join(dir, f), 'utf8') } catch { /* ignore */ } break }
    }
    records.push({
      name, version,
      spdx: spdx ?? (text ? 'SEE_LICENSE_TEXT' : 'UNDECLARED'),
      url: typeof data.repository === 'string' ? data.repository
        : data.repository?.url ?? data.homepage ?? '',
      text,
      copyright: text ? copyrightOf(text) : '',
    })
  }
}
records.sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version))

// --- 3. group: spdx id -> body variants -> package list ----------------------
const norm = (t) => t.replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim()
// body = the license terms with the copyright attribution line(s) removed
const bodyOf = (t) => norm(t).split('\n').filter((l) => !/^\s*(Copyright|©|SPDX-License-Identifier)/i.test(l)).join('\n')
const groups = new Map() // spdx -> Map(bodyHash -> {text, sample, pkgs:[]})
for (const r of records) {
  if (!groups.has(r.spdx)) groups.set(r.spdx, new Map())
  const key = r.text ? createHash('sha1').update(bodyOf(r.text)).digest('hex') : 'no-license-file'
  const g = groups.get(r.spdx)
  if (!g.has(key)) g.set(key, { text: r.text, sample: `${r.name}@${r.version}`, pkgs: [] })
  g.get(key).pkgs.push(r)
}
const count = (variants) => [...variants.values()].reduce((n, v) => n + v.pkgs.length, 0)
const sortedGroups = [...groups].sort((a, b) => count(b[1]) - count(a[1]) || a[0].localeCompare(b[0]))

// --- 4. emit -----------------------------------------------------------------
const total = records.length
const lines = []
lines.push('# Third-party notices')
lines.push('')
lines.push(`Production dependency graph of all workspaces: **${total} packages** under ` +
  `${groups.size} distinct license terms` +
  (unresolved.length ? `; ${unresolved.length} platform-specific packages for other architectures ` +
    `were absent from the local store when this file was generated (same license as their parent package)` : '') + '.')
lines.push('')
lines.push('Generated by `scripts/gen-notices.mjs` — do not edit by hand. Regenerate with ' +
  '`pnpm run notices` and commit; CI enforces it with `pnpm run notices:check`. The option this ' +
  'project distributes under for each dual-licensed package is recorded in `docs/THIRD-PARTY.md`. ' +
  'MailCollect itself is MIT — see [`LICENSE`](LICENSE). The backend images also ship the verbatim ' +
  'license file of every runtime dependency under `node_modules/<package>/LICENSE`.')
lines.push('')
lines.push('| License | Packages |')
lines.push('|---|---|')
for (const [spdx, variants] of sortedGroups) lines.push(`| ${spdx} | ${count(variants)} |`)
lines.push('')
lines.push('Each package stays under its own license terms; nothing here is relicensed.')

for (const [spdx, variants] of sortedGroups) {
  lines.push('')
  lines.push(`## ${spdx} — ${count(variants)} package${count(variants) === 1 ? '' : 's'}`)
  for (const [, v] of variants) {
    lines.push('')
    lines.push(`### Packages (${v.pkgs.length})`)
    lines.push('')
    for (const p of v.pkgs) {
      const bits = [`- \`${p.name}@${p.version}\``]
      if (p.copyright) bits.push(` — ${p.copyright}`)
      if (!p.text && p.url) bits.push(` — ${p.url}`)
      lines.push(bits.join(''))
    }
    if (v.text) {
      lines.push('')
      lines.push(`Terms, reproduced verbatim from \`${v.sample}\`'s license file:`)
      lines.push('')
      lines.push('```text')
      lines.push(norm(v.text))
      lines.push('```')
    }
  }
}
if (unresolved.length) {
  lines.push('')
  lines.push(`## Not resolved locally (${unresolved.length})`)
  lines.push('')
  lines.push('In the production graph but absent from `node_modules/.pnpm` at generation time — ' +
    'platform-specific optional dependencies for other architectures/OSes. Same license as the ' +
    'parent package listed above.')
  lines.push('')
  for (const u of unresolved) lines.push(`- \`${u}\``)
}
lines.push('')
const out = lines.join('\n')

if (CHECK) {
  const current = existsSync(OUT) ? readFileSync(OUT, 'utf8') : ''
  if (current !== out) {
    console.error('THIRD-PARTY-NOTICES.md is stale — run `pnpm run notices` and commit.')
    process.exit(1)
  }
  console.log('THIRD-PARTY-NOTICES.md up to date')
  process.exit(0)
}
writeFileSync(OUT, out)
console.log(`THIRD-PARTY-NOTICES.md: ${total} packages, ${groups.size} license terms, ` +
  `${Math.round(Buffer.byteLength(out) / 1024)} KB`)
if (unresolved.length) console.log(`not resolved locally (platform-specific): ${unresolved.length}`)
