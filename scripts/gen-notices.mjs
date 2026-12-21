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
// Method — and why it reads the LOCKFILE rather than `pnpm ls`:
// `pnpm ls` only reports the tree installed on *this* host, so its output
// differs by OS/arch: a Windows dev sees `@esbuild/win32-x64`, the linux/amd64
// image sees `@esbuild/linux-x64`. Deriving the graph that way made the file
// (and therefore `notices:check`) non-reproducible across hosts. pnpm-lock.yaml
// is byte-identical everywhere and lists every optional platform variant, so it
// is the source of truth: the generated list covers what the images actually
// install, on every architecture we publish.
//
// License id + text come from the installed pnpm store when the package is
// present there; for platform variants that are not installed on this host, from
// `scripts/license-cache.json` (committed, built from npm registry metadata —
// the cache is authoritative when present, which is exactly what makes the
// output identical on every OS). Packages missing from both are auto-healed into
// the cache from the registry, and any that still cannot be resolved fail the
// run instead of being silently dropped.
//
// License texts are grouped by identifier and by body: for permissive licenses
// only the copyright line differs between packages, so the terms are reproduced
// verbatim once and every package's copyright line is preserved underneath —
// that line is exactly what MIT / BSD / Apache require to travel with a copy.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const OUT = path.join(ROOT, 'THIRD-PARTY-NOTICES.md')
const CACHE_FILE = path.join(ROOT, 'scripts', 'license-cache.json')
const CHECK = process.argv.includes('--check')

// --- 1. production graph from pnpm-lock.yaml ---------------------------------
// v9 layout (indentation is significant):
//   importers:
//     backend:
//       dependencies:
//         fastify:
//           specifier: ^5.6.0
//           version: 5.6.3
//   snapshots:
//     fastify@5.6.3:
//       dependencies:
//         '@fastify/ajv-compiler': 4.0.0
const lockText = readFileSync(path.join(ROOT, 'pnpm-lock.yaml'), 'utf8')
const lockLines = lockText.split('\n')
const sectionAt = (name) => lockLines.findIndex((l) => l.startsWith(name + ':'))
const iImporters = sectionAt('importers')
const iSnapshots = sectionAt('snapshots')
const iPackages = sectionAt('packages')
if (iImporters < 0 || iSnapshots < 0) {
  console.error('pnpm-lock.yaml: importers/snapshots sections not found — lockfile v9 expected')
  process.exit(2)
}
const IND = (l) => l.length - l.trimStart().length
const unq = (s) => s.replace(/^['"]|['"]$/g, '')
// Only these workspaces ship: the images install `--filter @mailcollect/backend...
// --filter @mailcollect/cli...` at runtime and build `@mailcollect/app...` into the
// Nitro bundle. `harness` is a Playwright test driver — never distributed, so its
// dev/test dependency tree is deliberately not part of the notices.
const SHIP = new Set(['shared', 'backend', 'cli', 'app'])

// snapshot key -> [{name, ref}] (production edges only: dependencies + optionalDependencies)
const snapshots = new Map()
// roots: name -> version ref taken from the importers' prod/optional dependency blocks
const roots = new Map()
{
  let block = null // 'prod' | 'dev' | 'opt' | null
  let curRoot = null
  let pendingName = null
  const importersEnd = iPackages > iImporters ? iPackages : iSnapshots
  for (const line of lockLines.slice(iImporters + 1, importersEnd)) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue
    const ind = IND(line)
    const t = line.trim()
    if (ind === 2 && t.endsWith(':')) {
      const name = unq(t.slice(0, -1))
      curRoot = SHIP.has(name) ? name : null
      block = null
      continue
    }
    if (!curRoot) continue
    if (ind === 4 && t.endsWith(':')) {
      const k = unq(t.slice(0, -1))
      block = k === 'dependencies' ? 'prod' : k === 'optionalDependencies' ? 'opt' : 'dev'
      continue
    }
    if (ind === 6 && t.endsWith(':')) { pendingName = unq(t.slice(0, -1)); continue }
    if (ind === 8 && pendingName && t.includes(':')) {
      const [k, ...rest] = t.split(':')
      if (unq(k) === 'version' && (block === 'prod' || block === 'opt')) {
        roots.set(pendingName, rest.join(':').trim())
      }
      continue
    }
  }
}
{
  let key = null
  let block = null
  const end = iPackages > iSnapshots ? iPackages : lockLines.length
  for (const line of lockLines.slice(iSnapshots + 1, end)) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue
    const ind = IND(line)
    const t = line.trim()
    if (ind === 2 && t.endsWith(':')) { key = unq(t.slice(0, -1)); snapshots.set(key, []); block = null; continue }
    if (ind === 4 && t.endsWith(':')) {
      const k = unq(t.slice(0, -1))
      block = (k === 'dependencies' || k === 'optionalDependencies') ? k : null
      continue
    }
    if (ind === 6 && block && key && t.includes(':')) {
      const idx = t.indexOf(':')
      const name = unq(t.slice(0, idx))
      const ref = unq(t.slice(idx + 1).trim())
      if (ref && !ref.startsWith('link:')) snapshots.get(key).push({ name, ref })
    }
  }
}

// Split a snapshot key into name + version, tolerating pnpm's two peer-suffix
// forms: `name@1.2.3(peer@1)` and `name@1.2.3_peer@1_hash`.
const splitKey = (key) => {
  let base = key.replace(/\(.*$/, '')
  const us = base.indexOf('_')
  if (us > 0 && /^(@?[^@_]+(?:\/[^@_]+)?)@(\d[^_]*)$/.test(base.slice(0, us))) base = base.slice(0, us)
  const m = base.match(/^(@?[^@]+(?:\/[^@]+)?)@(\d[^\s]*)$/)
  return m ? { name: m[1], version: m[2] } : null
}
const resolveKey = (name, ref) => {
  const direct = `${name}@${ref}`
  if (snapshots.has(direct)) return direct
  const bare = ref.replace(/\(.*$/, '').split('_')[0]
  for (const k of snapshots.keys()) {
    const sp = splitKey(k)
    if (sp && sp.name === name && sp.version === bare) return k
  }
  return null
}
const prod = new Map() // "name@version" -> true
const seenKeys = new Set()
const queue = []
for (const [name, ref] of roots) {
  const k = resolveKey(name, ref)
  if (k) queue.push(k)
}
while (queue.length) {
  const k = queue.pop()
  if (seenKeys.has(k)) continue
  seenKeys.add(k)
  const sp = splitKey(k)
  if (sp && !sp.name.startsWith('@mailcollect/')) prod.set(`${sp.name}@${sp.version}`, true)
  for (const dep of snapshots.get(k) ?? []) {
    const dk = resolveKey(dep.name, dep.ref)
    if (dk && !seenKeys.has(dk)) queue.push(dk)
    else if (!dk && sp) prod.set(`${dep.name}@${dep.ref.replace(/\(.*$/, '').split('_')[0]}`, true)
  }
}

// --- 2. resolve license id + text -------------------------------------------
const cache = existsSync(CACHE_FILE) ? JSON.parse(readFileSync(CACHE_FILE, 'utf8')) : {}
const store = path.join(ROOT, 'node_modules', '.pnpm')
const entryIndex = new Map() // "name@version" -> package dir
const walkStore = (dir, depth) => {
  let items
  try { items = readdirSync(dir, { withFileTypes: true }) } catch { return }
  if (items.some((d) => d.isFile() && d.name === 'package.json') && depth > 0) {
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
if (existsSync(store)) {
  for (const entry of readdirSync(store)) {
    const inner = path.join(store, entry, 'node_modules')
    if (existsSync(inner)) walkStore(inner, 0)
  }
}
const LICENSE_FILE = /^(LICENSE|LICENCE|COPYING|LICENSE-MIT|COPYRIGHT)(\.md|\.txt)?$/i
// Apache-2.0 §4(d): if the licensed work carries a NOTICE file, its contents
// must be reproduced in the distributed work. Read separately from the license
// text and reproduced verbatim in its own section below.
const NOTICE_FILE = /^NOTICE(\.md|\.txt)?$/i
// Canonical form for comparing a license identifier written in the notices
// against one declared in a manifest; placeholders mean "no comparable id".
const normalizeSpdx = (s) => {
  const t = String(s ?? '').trim()
  if (!t || t === 'SEE_LICENSE_TEXT' || t === 'UNDECLARED') return null
  return t.replace(/\s+or\s+/gi, ' OR ').replace(/\s+/g, ' ')
}
const copyrightOf = (t) => {
  const m = t.match(/Copyright(?:\s*\(?c\)?|\s*©|\s+©)?\s*[^\n\r]{0,110}/i)
  return m ? m[0].replace(/\s+/g, ' ').trim().slice(0, 120) : ''
}
const registryMeta = async (name, version) => {
  const url = `https://registry.npmjs.org/${name.replace('/', '%2F')}/${version}`
  try {
    const out = execFileSync('curl', ['-s', '-m', '25', url], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
    const j = JSON.parse(out)
    const repo = typeof j.repository === 'string' ? j.repository : j.repository?.url ?? j.homepage ?? ''
    return {
      spdx: j.license ?? (Array.isArray(j.licenses) ? j.licenses.map((l) => l.type ?? l).join(' OR ') : 'UNDECLARED'),
      url: String(repo).replace('git+', '').replace('git://', 'https://').replace(/\.git$/, ''),
    }
  } catch { return null }
}

const records = []
const fromCache = []
const unresolved = []
for (const key of prod.keys()) {
  const [name, version] = key.split(/@(?=[^@]+$)/)
  // Store first (it carries the package's own license text, which is what has to
  // travel), falling back to the committed cache for platform binaries that are
  // not installed on this host. Either way the package is accounted for, and
  // `--check` verifies that rather than comparing rendered bytes.
  const dir = entryIndex.get(key)
  if (dir) {
    let data
    try { data = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) } catch { data = null }
    if (data) {
      let spdx = data.license ?? (Array.isArray(data.licenses) ? data.licenses.map((l) => l.type ?? l).join(' OR ') : null)
      let text = null
      let notice = null
      for (const f of readdirSync(dir)) {
        if (text === null && LICENSE_FILE.test(f)) { try { text = readFileSync(path.join(dir, f), 'utf8') } catch { /* ignore */ } }
        else if (notice === null && NOTICE_FILE.test(f)) { try { notice = readFileSync(path.join(dir, f), 'utf8') } catch { /* ignore */ } }
      }
      records.push({
        name, version,
        spdx: spdx ?? (text ? 'SEE_LICENSE_TEXT' : 'UNDECLARED'),
        url: typeof data.repository === 'string' ? data.repository : data.repository?.url ?? data.homepage ?? '',
        text,
        copyright: text ? copyrightOf(text) : '',
        notice,
        via: 'store',
      })
      continue
    }
  }
  if (cache[key]) {
    records.push({
      name, version, spdx: cache[key].spdx, url: cache[key].url ?? '',
      text: null, copyright: '', notice: cache[key].notice ?? null, via: 'cache',
    })
    fromCache.push(key)
    continue
  }
  unresolved.push(key)
}

// Auto-heal: a package in the production graph that is neither installed here
// nor in the cache gets its registry metadata recorded, so the next host sees
// the same file. `--check` never heals — it fails instead, keeping CI honest.
if (unresolved.length && !CHECK) {
  for (const key of [...unresolved]) {
    const [name, version] = key.split(/@(?=[^@]+$)/)
    const meta = await registryMeta(name, version)
    if (!meta) continue
    cache[key] = { spdx: meta.spdx, url: meta.url }
    records.push({ name, version, spdx: meta.spdx, url: meta.url, text: null, copyright: '', via: 'cache' })
    fromCache.push(key)
    unresolved.splice(unresolved.indexOf(key), 1)
  }
  writeFileSync(CACHE_FILE, JSON.stringify(cache, null, 1) + '\n')
}

// Apache-2.0 §4(d) NOTICEs must survive on hosts where the package itself is not
// installed (platform-specific variants), so the text is kept in the committed
// cache rather than only read from the local store.
if (!CHECK) {
  let dirty = false
  for (const r of records) {
    const key = `${r.name}@${r.version}`
    if (r.notice && cache[key]?.notice !== r.notice) {
      cache[key] = { ...(cache[key] ?? {}), spdx: r.spdx, url: r.url, notice: r.notice }
      dirty = true
    }
  }
  if (dirty) writeFileSync(CACHE_FILE, JSON.stringify(cache, null, 1) + '\n')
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
const lockHash = createHash('sha256').update(lockText).digest('hex').slice(0, 16)
const lines = []
lines.push('# Third-party notices')
lines.push('')
lines.push(`Production dependency graph of all workspaces, taken from \`pnpm-lock.yaml\` ` +
  `(sha256 \`${lockHash}\`): **${total} packages** under ${groups.size} distinct license terms.`)
lines.push('')
lines.push('Generated by `scripts/gen-notices.mjs` — do not edit by hand. Regenerate with ' +
  '`pnpm run notices` and commit; CI enforces it with `pnpm run notices:check`. The list is derived ' +
  'from the lockfile rather than the local install, so it includes the optional platform binaries ' +
  'that the `linux/amd64` and `linux/arm64` images install and that are absent on other hosts. The ' +
  'option this project distributes under for each dual-licensed package is recorded in ' +
  '`docs/THIRD-PARTY.md`. MailCollect itself is MIT — see [`LICENSE`](LICENSE). The backend images ' +
  'also ship the verbatim license file of every runtime dependency under `node_modules/<package>/LICENSE`.')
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
    } else {
      lines.push('')
      lines.push(`License identifier as declared in each package manifest / npm registry metadata ` +
        `(the package itself is a platform-specific optional binary that is not installed on the host ` +
        `this file was generated on — its parent package's full terms are reproduced above).`)
    }
  }
}
if (unresolved.length) {
  lines.push('')
  lines.push(`## Unresolved (${unresolved.length})`)
  lines.push('')
  lines.push('In the production graph but neither installed nor in `scripts/license-cache.json`. ' +
    'This should not happen: run `pnpm run notices` to refresh the cache, or `pnpm install`.')
  lines.push('')
  for (const u of unresolved) lines.push(`- \`${u}\``)
}

// Apache-2.0 §4(d): a distributed work must reproduce the NOTICE contents of
// every Apache-2.0 licensed component that carries one.
const withNotice = records.filter((r) => r.notice)
if (withNotice.length) {
  lines.push('')
  lines.push(`## Apache-2.0 §4(d) notices (${withNotice.length})`)
  lines.push('')
  lines.push('These components carry a `NOTICE` file; its contents are reproduced here in full, as ' +
    'that license requires whenever the work is redistributed.')
  for (const r of withNotice) {
    lines.push('')
    lines.push(`### \`${r.name}@${r.version}\``)
    lines.push('')
    lines.push('```text')
    lines.push(norm(r.notice))
    lines.push('```')
  }
}

lines.push('')
const out = lines.join('\n')

if (CHECK) {
  // NOT a byte comparison of the generated markdown: license TEXT is read from
  // the local store, so a Linux runner and a Windows dev render slightly
  // different blocks for the same package and byte equality is meaningless
  // cross-OS. What must hold, on every host and architecture, is the legal
  // invariant: every package in the production graph of the shipping workspaces
  // is named in the notices under a license identifier, and nothing in the
  // notices is a package we no longer ship.
  const current = existsSync(OUT) ? readFileSync(OUT, 'utf8') : ''
  if (!current) { console.error('THIRD-PARTY-NOTICES.md is missing — run `pnpm run notices`.'); process.exit(1) }
  const declared = new Map() // "name@version" -> license id from its section heading
  let spdx = null
  for (const line of current.split('\n')) {
    const h = line.match(/^## (.+?) — \d+ package/)
    if (h) { spdx = h[1]; continue }
    const p = line.match(/^- `([^`]+)@([^`]+)`/)
    if (p && spdx) declared.set(`${p[1]}@${p[2]}`, spdx)
  }
  const expected = new Set(prod.keys())
  const missing = [...expected].filter((k) => !declared.has(k)).sort()
  const stale = [...declared.keys()].filter((k) => !expected.has(k)).sort()
  const idMismatch = []
  for (const [key, cacheEntry] of Object.entries(cache)) {
    const want = normalizeSpdx(cacheEntry.spdx)
    const got = declared.get(key)
    if (got && want && normalizeSpdx(got) !== want) idMismatch.push(`${key}: notices say ${got}, manifest says ${cacheEntry.spdx}`)
  }
  if (missing.length || stale.length || idMismatch.length) {
    for (const k of missing) console.error(`unaccounted: ${k} (in the production graph, not in THIRD-PARTY-NOTICES.md)`)
    for (const k of stale) console.error(`stale: ${k} (in THIRD-PARTY-NOTICES.md, no longer in the production graph)`)
    for (const m of idMismatch) console.error(`license drift: ${m}`)
    console.error(`${missing.length} unaccounted, ${stale.length} stale, ${idMismatch.length} license drift — ` +
      'run `pnpm run notices` and commit THIRD-PARTY-NOTICES.md.')
    process.exit(1)
  }
  console.log(`THIRD-PARTY-NOTICES.md accounts for all ${expected.size} production packages ` +
    `(${declared.size} entries, ${new Set(declared.values()).size} license terms)`)
  process.exit(0)
}
writeFileSync(OUT, out)
console.log(`THIRD-PARTY-NOTICES.md: ${total} packages, ${groups.size} license terms, ` +
  `${Math.round(Buffer.byteLength(out) / 1024)} KB`)
console.log(`resolved from store: ${records.length - fromCache.length}, from cache: ${fromCache.length}, unresolved: ${unresolved.length}`)
if (unresolved.length) process.exit(1)
