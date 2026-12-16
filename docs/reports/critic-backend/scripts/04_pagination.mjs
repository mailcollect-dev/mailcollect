// Phase 4: cursor pagination consistency — walk ALL pages of the 60 fixtures,
// expect exactly 60 distinct ids, deterministic order, stable total.
import { httpReq, writeResult } from './lib.mjs'
import fs from 'node:fs'
const sess = JSON.parse(fs.readFileSync('C:/Users/mauro/projects/mailcollect/.critic-be/session.json', 'utf8'))
const R = { ts: new Date().toISOString() }
const base = 'subject=' + encodeURIComponent('PAGE-fixture')
let cursor = null
let pages = 0
const ids = []
let totalSeen = null
let orderViolations = 0
let prevKey = null
for (;;) {
  const url = `/api/v1/messages?${base}&limit=7${cursor ? '&cursor=' + encodeURIComponent(cursor) : ''}`
  const res = await httpReq('GET', url, { token: sess.mcToken })
  if (res.status !== 200) { R.error = { status: res.status, body: res.text }; break }
  pages++
  for (const it of res.json.items) {
    ids.push(it.id)
    const key = `${it.receivedAt}|${it.id}`
    if (prevKey && key >= prevKey) orderViolations++ // must be strict desc (receivedAt,id)
    prevKey = key
  }
  if (totalSeen === null) totalSeen = res.json.total
  else if (totalSeen !== res.json.total) R.totalDrift = { first: totalSeen, now: res.json.total }
  cursor = res.json.nextCursor
  if (!cursor || pages > 30) break
}
const distinct = new Set(ids)
R.pages = pages
R.collected = ids.length
R.distinct = distinct.size
R.total = totalSeen
R.orderViolations = orderViolations
R.badCursor = await (async () => {
  const bogus = await httpReq('GET', `/api/v1/messages?${base}&limit=7&cursor=${encodeURIComponent('bogus!!')}`, { token: sess.mcToken })
  return { status: bogus.status, code: bogus.json?.error?.code }
})()
R.pass = ids.length === 60 && distinct.size === 60 && totalSeen === 60 && orderViolations === 0 && !R.totalDrift
writeResult('04-pagination.json', R)
console.log('pagination', { pages: R.pages, collected: R.collected, distinct: R.distinct, total: R.total, pass: R.pass })
