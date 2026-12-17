// Mock SMTP-ingest stand-in: builds a message through the same raw-MIME path as
// the seed, runs per-user filters, records webhook deliveries, publishes live events.
import type { StoredMessage, MsgDef } from './seed'
import { buildHeaders, buildRaw, snippetOf, INGEST_TEMPLATES } from './seed'
import { db, nextId, stateFor } from './store'
import { applyFiltersForUser, isVisibleTo, matchGroup } from './visibility'
import { emitLive } from './live'
import { toSummary } from './mappers'

export function simulateIngest(source: 'button' | 'interval'): StoredMessage {
  const d = db()
  const tpl = INGEST_TEMPLATES[d.ingestTemplate % INGEST_TEMPLATES.length] ?? INGEST_TEMPLATES[0]
  if (!tpl) throw new Error('no ingest templates')
  d.ingestTemplate += 1
  const counter = d.ingestTemplate
  const def: MsgDef = {
    ...tpl,
    at: new Date().toISOString(),
    subject: tpl.subject.replace('#%d', `#${100 + counter}`).replace('run #%', 'run #'),
    text: tpl.text,
    html: tpl.html?.replace('#%d', `#${100 + counter}`) ?? null,
    messageId: nextId('mid') + '@sim.dev',
  }
  if (!def.subject.includes('#')) def.subject = `${def.subject} #${100 + counter}`
  const headers = buildHeaders(def)
  const raw = buildRaw(def, headers)
  const msg: StoredMessage = {
    id: nextId('msg'),
    receivedAt: def.at,
    from: def.from,
    to: def.to,
    cc: [],
    bcc: [],
    subject: def.subject,
    messageId: def.messageId ?? null,
    inReplyTo: null,
    references: [],
    textBody: def.text ?? null,
    htmlBody: def.html ?? null,
    headers,
    attachments: [],
    raw,
    snippet: snippetOf(def),
  }
  d.messages.unshift(msg)
  for (const u of d.users) stateFor(u.id, msg.id)

  // per-user filters fire on arrival
  for (const u of d.users) applyFiltersForUser(msg, u.id)

  // webhook deliveries (deterministic alternating outcome, at-least-once stub)
  let n = 0
  for (const wh of d.webhooks) {
    if (!wh.enabled) continue
    const t = wh.binding
    let fires = false
    if (t.kind === 'rule') {
      const rule = d.rules.find(r => r.id === t.ruleId)
      fires = !!rule && matchGroup(msg, rule.match)
    } else if (t.kind === 'user') {
      const user = d.users.find(x => x.id === t.userId)
      fires = !!user && isVisibleTo(msg, user)
    } else if (t.kind === 'group') {
      const group = d.groups.find(g => g.id === t.groupId)
      fires = !!group && group.memberIds.some(uid => {
        const u = d.users.find(x => x.id === uid)
        return !!u && isVisibleTo(msg, u)
      })
    } else if (t.kind === 'anonymous') {
      const anon = d.users.find(x => x.id === 'anonymous')
      fires = !!anon && isVisibleTo(msg, anon)
    }
    if (!fires) continue
    n += 1
    const failed = (d.seq + n) % 4 === 0
    d.deliveries.unshift({
      id: nextId('dlv'),
      webhookId: wh.id,
      messageId: msg.id,
      attempt: failed ? wh.maxAttempts : 1,
      statusCode: failed ? 503 : 200,
      status: failed ? ('failed' as const) : ('ok' as const),
      error: failed ? `mock upstream 503 after ${wh.maxAttempts} attempts` : null,
      durationMs: failed ? 210 : 35,
      createdAt: new Date().toISOString(),
    })
  }

  emitLive({ type: 'message_ingested', message: toSummary(msg, 'anonymous') })
  return msg
}
