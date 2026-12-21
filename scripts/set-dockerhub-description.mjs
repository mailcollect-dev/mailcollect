#!/usr/bin/env node
// Push the Docker Hub repository description/full description for our images.
//
//   node scripts/set-dockerhub-description.mjs [--dry-run]
//
// Why this is a script in the repo rather than text pasted into the Docker Hub
// web UI: a `docker pull` is a distribution of MIT-licensed binaries, and the
// terms have to be discoverable where the binaries are. The description is also
// the only place a puller sees the license before they run a container, so it
// belongs under version control next to the code that produces the images, and
// it is re-applied on every release so it cannot drift from reality.
//
// Requires DOCKERHUB_USERNAME + DOCKERHUB_TOKEN (a Docker Hub personal access
// token with the "read/write" repository scope — the Docker Desktop login is not
// an API credential). Those are the same secrets release.yml already uses to push.
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const NAMESPACE = process.env.DOCKERHUB_NAMESPACE || 'mailcollect'
const REPOS = ['mailcollect', 'mailcollect-app', 'mailcollect-all']
const DRY = process.argv.includes('--dry-run')

const full = fs.readFileSync(path.join(ROOT, 'docs', 'docker-hub', 'description.md'), 'utf8').trim()
const short = fs.readFileSync(path.join(ROOT, 'docs', 'docker-hub', 'short-description.txt'), 'utf8').trim()

if (short.length > 100) {
  console.error(`short description is ${short.length} chars; Docker Hub caps it at 100`)
  process.exit(1)
}
const payload = JSON.stringify({ description: short, full_description: full })
console.log(`namespace: ${NAMESPACE}`)
for (const r of REPOS) console.log(`  -> ${NAMESPACE}/${r}  (${short.length} chars summary, ${full.length} chars body)`)

if (DRY) {
  console.log('\n--dry-run: not authenticated, no request sent')
  process.exit(0)
}

const user = process.env.DOCKERHUB_USERNAME
const token = process.env.DOCKERHUB_TOKEN
if (!user || !token) {
  console.error('DOCKERHUB_USERNAME / DOCKERHUB_TOKEN not set — cannot update the listings')
  process.exit(1)
}
const auth = 'Basic ' + Buffer.from(`${user}:${token}`).toString('base64')

// Hub accepts PATCH (PUT on the legacy route now answers 405). Some tokens are
// refused on the legacy /v2/repositories route but accepted on the newer
// namespace-scoped one, so try both. A token needs repo write permission;
// historically description writes also demanded the delete scope — if both
// routes 403, regenerate the token with read+write+delete.
const routes = (repo) => [
  `https://hub.docker.com/v2/repositories/${NAMESPACE}/${repo}/`,
  `https://hub.docker.com/v2/namespaces/${NAMESPACE}/repositories/${repo}/`,
]
const patch = async (repo) => {
  let lastErr = null
  for (const url of routes(repo)) {
    try {
      const res = await fetch(url, {
        method: 'PATCH',
        headers: { Authorization: auth, 'Content-Type': 'application/json' },
        body: payload,
      })
      if (res.ok) return { route: url, json: await res.json() }
      lastErr = new Error(`${url} -> HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`)
    } catch (e) {
      lastErr = e
    }
  }
  throw lastErr ?? new Error('no route attempted')
}
const get = async (repo) => {
  const res = await fetch(`https://hub.docker.com/v2/repositories/${NAMESPACE}/${repo}/`)
  if (!res.ok) throw new Error(`verify GET failed: HTTP ${res.status}`)
  return res.json()
}

let failed = 0
for (const repo of REPOS) {
  try {
    await patch(repo)
    const back = await get(repo)
    const okShort = (back.description || '').trim() === short
    const okFull = (back.full_description || '').trim() === full
    console.log(`${NAMESPACE}/${repo}: ${okShort && okFull ? 'description verified on Hub' : 'WRITTEN BUT VERIFICATION MISMATCH'}` +
      ` (summary=${back.description?.length ?? 0}, body=${back.full_description?.length ?? 0})`)
    if (!okShort || !okFull) failed++
  } catch (e) {
    console.error(`${NAMESPACE}/${repo}: ${e.message}`)
    failed++
  }
}
process.exit(failed ? 1 : 0)
