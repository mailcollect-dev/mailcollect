// Deterministic in-memory seed for the dev mock backend. Fixed clock (2026-12-14),
// no RNG: the same instance state on every boot. This file is dev-only; the real
// backend replaces /api/v1 entirely (Fastify + SQLite/PG).
import type { Folder, MessageFilter, VisibilityRule } from '@mailcollect/shared'
import type {
  AdminGroup, AdminSettings, ApiTokenInfo, AuditEntry, Prefs, Webhook, WebhookDelivery,
} from '#shared/types'
import { DEFAULT_PREFS } from '#shared/types'

export interface StoredAttachment {
  id: string
  filename: string
  mimeType: string
  dataB64: string
}

export interface StoredMessage {
  id: string
  receivedAt: string
  from: string
  to: string[]
  cc: string[]
  bcc: string[]
  subject: string
  messageId: string | null
  inReplyTo: string | null
  references: string[]
  textBody: string | null
  htmlBody: string | null
  headers: Array<{ name: string; value: string }>
  attachments: StoredAttachment[]
  raw: string
  snippet: string
}

export interface UserRecord {
  id: string
  email: string
  name: string | null
  role: 'admin' | 'user'
  enabled: boolean
  createdAt: string
  password: string
}

export interface UserState {
  read: boolean
  deleted: boolean
  starred: boolean
  folderIds: string[]
}

export interface DbUserFolder extends Folder {
  userId: string
}

export interface Db {
  users: UserRecord[]
  groups: AdminGroup[]
  folders: DbUserFolder[]
  messages: StoredMessage[]
  states: Record<string, Record<string, UserState>>
  prefs: Record<string, Prefs>
  rules: VisibilityRule[]
  filters: MessageFilter[]
  webhooks: Webhook[]
  deliveries: WebhookDelivery[]
  audit: AuditEntry[]
  settings: AdminSettings
  sessions: Record<string, string> // sessionToken -> userId
  revoked: string[] // logged-out session tokens (dev-stub revocation list)
  tokens: Array<{ token: string; userId: string; info: ApiTokenInfo }>
  seq: number
  ingestTemplate: number
}

// ---------- tiny constants ----------
const PNG_1X1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
const CSV_B64 = Buffer.from('id,name,amount\n1,Widget,9.99\n2,Gadget,19.99\n3,Gizmo,4.50\n').toString('base64')
const TXT_B64 = Buffer.from('Manual QA notes\n==============\n- inbox loads fast\n- raw tab copies fine\n- check unicode subjects\n').toString('base64')
// minimal valid single-page PDF
const PDF_B64 = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n'
  + '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 100]/Contents 4 0 R>>endobj\n'
  + '4 0 obj<</Length 44>>stream\nBT /F1 18 Tf 20 60 Td (MailCollect demo) Tj ET\nendstream endobj\n'
  + 'trailer<</Size 5/Root 1 0 R>>\n%%EOF',
).toString('base64')

const BOUNDARY = 'mc-seed-boundary-42'

function rfc2047(subj: string): string {
  return `=?UTF-8?B?${Buffer.from(subj, 'utf8').toString('base64')}?=`
}

export function buildHeaders(def: MsgDef): Array<{ name: string; value: string }> {
  const h: Array<{ name: string; value: string }> = [
    { name: 'Return-Path', value: def.from.replace(/^.*<([^>]+)>.*$/, '<$1>') },
    { name: 'From', value: def.from },
    { name: 'To', value: def.to.join(', ') },
  ]
  if (def.cc?.length) h.push({ name: 'Cc', value: def.cc.join(', ') })
  h.push(
    { name: 'Subject', value: rfc2047(def.subject) },
    { name: 'Date', value: def.at },
    { name: 'Message-ID', value: def.messageId ?? '<none>' },
  )
  if (def.inReplyTo) h.push({ name: 'In-Reply-To', value: def.inReplyTo })
  if (def.references?.length) h.push({ name: 'References', value: def.references.join(' ') })
  h.push(
    { name: 'MIME-Version', value: '1.0' },
    { name: 'X-Mailer', value: def.mailer ?? 'MailCollect/0.1' },
  )
  for (const [name, value] of Object.entries(def.xHeaders ?? {})) h.push({ name, value })
  return h
}

export function buildRaw(def: MsgDef, headers: Array<{ name: string; value: string }>): string {
  const parts: Array<{ type: string; body: string; transfer?: string; filename?: string }> = []
  if (def.text != null) parts.push({ type: 'text/plain; charset=utf-8', body: def.text })
  if (def.html != null) parts.push({ type: 'text/html; charset=utf-8', body: def.html })
  const isMultipart = parts.length > 1 || (def.attachments?.length ?? 0) > 0
  const lines: string[] = headers.map(h => `${h.name}: ${h.value}`)
  if (!isMultipart) {
    const p = parts[0] ?? { type: 'text/plain; charset=utf-8', body: '' }
    lines.push(`Content-Type: ${p.type}`, 'Content-Transfer-Encoding: quoted-printable', '', p.body)
    return lines.join('\r\n')
  }
  lines.push(`Content-Type: multipart/mixed; boundary="${BOUNDARY}"`)
  if (parts.length > 1) {
    lines.push('', `--${BOUNDARY}`, 'Content-Type: multipart/alternative; boundary="alt-mc-42"')
    for (const p of parts) {
      lines.push(
        '', `--alt-mc-42`, `Content-Type: ${p.type}`,
        'Content-Transfer-Encoding: quoted-printable', '', p.body,
      )
    }
    lines.push('', '--alt-mc-42--')
  } else if (parts.length === 1) {
    const p0 = parts[0]
    if (p0) lines.push('', `--${BOUNDARY}`, `Content-Type: ${p0.type}`, 'Content-Transfer-Encoding: quoted-printable', '', p0.body)
  }
  for (const a of def.attachments ?? []) {
    lines.push(
      '', `--${BOUNDARY}`, `Content-Type: ${a.mimeType}; name="${a.filename}"`,
      'Content-Transfer-Encoding: base64', `Content-Disposition: attachment; filename="${a.filename}"`, '', a.dataB64,
    )
  }
  lines.push('', `--${BOUNDARY}--`)
  return lines.join('\r\n')
}

export function snippetOf(def: MsgDef): string {
  const src = (def.text ?? def.html ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
  return src.slice(0, 110)
}

export interface MsgDef {
  at: string
  from: string
  to: string[]
  cc?: string[]
  subject: string
  messageId?: string | null
  inReplyTo?: string | null
  references?: string[]
  text?: string | null
  html?: string | null
  mailer?: string
  xHeaders?: Record<string, string>
  attachments?: StoredAttachment[]
}

// ---------- instance ----------
export function createSeedDb(): Db {
  const users: UserRecord[] = [
    { id: 'anonymous', email: 'anonymous', name: 'Anonymous', role: 'user', enabled: true, createdAt: '2026-11-30T00:00:00Z', password: '' },
    { id: 'u_admin', email: 'admin@mailcollect.dev', name: 'Ada Root', role: 'admin', enabled: true, createdAt: '2026-11-30T00:00:00Z', password: 'admin1234' },
    { id: 'u_alice', email: 'alice@acme.dev', name: 'Alice Nguyen', role: 'user', enabled: true, createdAt: '2026-12-01T09:00:00Z', password: 'user1234' },
    { id: 'u_bob', email: 'bob@acme.dev', name: 'Bob Okafor', role: 'user', enabled: true, createdAt: '2026-12-01T09:05:00Z', password: 'user1234' },
  ]
  const groups: AdminGroup[] = [{ id: 'g_devs', name: 'developers', memberIds: ['u_alice', 'u_bob'] }]

  const folders: DbUserFolder[] = []
  for (const u of users) {
    folders.push(
      { id: `f_${u.id}_inbox`, userId: u.id, name: 'Inbox', system: true },
      { id: `f_${u.id}_starred`, userId: u.id, name: 'Starred', system: true },
      { id: `f_${u.id}_archive`, userId: u.id, name: 'Archive', system: true },
    )
  }
  folders.push(
    { id: 'lbl_anon_verify', userId: 'anonymous', name: 'Verify', system: false },
    { id: 'lbl_alice_news', userId: 'u_alice', name: 'Newsletters', system: false },
    { id: 'lbl_alice_ci', userId: 'u_alice', name: 'CI Runs', system: false },
    { id: 'lbl_bob_finance', userId: 'u_bob', name: 'Finance', system: false },
  )

  const messages: StoredMessage[] = []
  const defs: MsgDef[] = []
  let n = 0
  const t = (hoursBack: number, min = 0) => {
    const d = new Date(Date.parse('2026-12-14T08:30:00Z') - hoursBack * 3600_000 - min * 60_000)
    return d.toISOString()
  }
  const mid = (slug: string) => `<${slug}-00${++n}@example-app.dev>`

  // -- thread: release planning (6 msgs) --
  const threadSpeakers = [
    ['"Carol Vega" <carol@acme.dev>', ['bob@acme.dev', 'alice@acme.dev']],
    ['"Bob Okafor" <bob@acme.dev>', ['carol@acme.dev', 'alice@acme.dev']],
    ['"Alice Nguyen" <alice@acme.dev>', ['carol@acme.dev', 'bob@acme.dev']],
    ['"Carol Vega" <carol@acme.dev>', ['alice@acme.dev']],
    ['"Bob Okafor" <bob@acme.dev>', ['carol@acme.dev', 'alice@acme.dev']],
    ['"Carol Vega" <carol@acme.dev>', ['bob@acme.dev', 'alice@acme.dev']],
  ]
  const threadBodies = [
    'Team — v2.4 ships Thursday. Blocking items: checkout email templates + password reset flow.',
    'The reset link template is still pointing at staging.acme.dev. Fix is in review.',
    'I traced the broken unsubscribe link to the new layout wrapper. Patch attached in MR 208.',
    'Thanks! Anything else before the freeze?',
    'One more: the welcome email is missing the plain-text alternative. Otherwise LGTM.',
    'Great catch — shipping the fix now. Freeze holds at 17:00 UTC.',
  ]
  const threadIds: string[] = []
  threadSpeakers.forEach(([from, to], i) => {
    const id = mid(`release-${i + 1}`)
    threadIds.push(id)
    defs.push({
      at: t(50 - i * 4, i * 17),
      from: from as string,
      to: to as string[],
      subject: 'Release plan for v2.4',
      messageId: id,
      inReplyTo: i === 0 ? null : threadIds[i - 1],
      references: threadIds.slice(0, i),
      text: threadBodies[i],
      html: `<div style="font-family:sans-serif"><p>${threadBodies[i]}</p></div>`,
      xHeaders: { 'X-MailCollect': 'team-thread', 'X-Project-ID': 'acme-web' },
    })
  })

  // -- duplicate Message-ID pair (dev re-sends) --
  defs.push({
    at: t(8, 12), from: '"Acme" <hello@acme.dev>', to: ['signup@example.com'],
    subject: 'Welcome to Acme!', messageId: '<welcome-42@acme.dev>',
    text: 'Welcome! Your account is ready.',
    html: '<h1>Welcome to Acme!</h1><p>Your account is ready.</p><img src="https://tracker.acme.dev/pixel.gif" alt="">',
  })
  defs.push({
    at: t(8, 4), from: '"Acme" <hello@acme.dev>', to: ['signup@example.com'],
    subject: 'Welcome to Acme! (resend)', messageId: '<welcome-42@acme.dev>',
    text: 'Welcome! Your account is ready. (second send — same Message-ID as before)',
    html: '<h1>Welcome to Acme!</h1><p>Second send with the same Message-ID on purpose.</p>',
    xHeaders: { 'X-Resend': '1' },
  })

  // -- unicode subjects --
  defs.push({
    at: t(3, 41), from: '"Marketing Acme" <marketing@acme.dev>', to: ['news@acme.dev'],
    subject: 'Re: Campaña de Navidad 🎉 — ¡URGENTE!',
    text: 'La campaña navideña se envía mañana. Revisad las plantillas.',
    html: '<p lang="es">La <b>campaña navideña</b> se envía mañana. 🎉 Revisad las plantillas.</p>',
    xHeaders: { 'X-Project-ID': 'acme-web' },
  })
  defs.push({
    at: t(20, 5), from: '"CI Bot" <ci@acme.dev>', to: ['alice@acme.dev'],
    subject: '日本語の確認依頼 — ステージング環境',
    text: 'ステージング環境のデプロイが完了しました。確認をお願いします。',
  })
  defs.push({
    at: t(31, 22), from: '"Billing Acme" <billing@acme.dev>', to: ['bob@acme.dev'],
    subject: 'Überprüfung der Rechnungsstellung ✓',
    text: 'Bitte prüfen Sie die folgende Rechnung. Rechnung Nr. 2026-114.',
    html: '<p>Bitte prüfen Sie die folgende Rechnung. <b>Rechnung Nr. 2026-114.</b></p>',
    attachments: [{ id: 'att_pdf_1', filename: 'rechnung-2026-114.pdf', mimeType: 'application/pdf', dataB64: PDF_B64 }],
  })
  defs.push({
    at: t(1, 3), from: '"QA" <qa@acme.dev>', to: ['alice@acme.dev', 'bob@acme.dev'],
    subject: '🧪 Test e-mail: naïve café — Ω “smart quotes” ∑',
    text: 'Unicode round-trip check: é, ü, 中文, 🇯🇵, emoji 🔒.',
    html: '<p>Unicode round-trip check: é, ü, 中文, 🇯🇵, emoji 🔒.</p>',
    xHeaders: { 'X-MailCollect': 'dev-tooling' },
  })

  // -- transactional / provider mail --
  defs.push({
    at: t(0, 12), from: '"Stripe" <noreply@stripe.com>', to: ['billing@acme.dev'],
    subject: 'Payment succeeded: $1,249.00',
    text: 'A payment of $1,249.00 succeeded on account acct_1Qdev.',
    html: '<div style="font-family:sans-serif"><h2>Payment succeeded</h2><p>$1,249.00 on acct_1Qdev</p><img src="https://stripe.com/img/pixel.gif" alt=""></div>',
    xHeaders: { 'X-MailCollect': 'dev-tooling' },
  })
  defs.push({
    at: t(2, 33), from: '"GitHub Actions" <noreply@github.com>', to: ['alice@acme.dev'],
    subject: 'Workflow failed: acme/web — main',
    text: 'Run #4102 failed: e2e suite (12 tests failed).',
    xHeaders: { 'X-MailCollect': 'dev-tooling' },
  })
  defs.push({
    at: t(2, 40), from: '"GitHub Actions" <noreply@github.com>', to: ['alice@acme.dev'],
    subject: 'Workflow succeeded: acme/web — main',
    text: 'Run #4103 succeeded in 4m 12s.',
    xHeaders: { 'X-MailCollect': 'dev-tooling' },
  })
  defs.push({
    at: t(5, 47), from: '"AWS SES" <no-reply@ses.amazon.com>', to: ['delivery-test@acme.dev'],
    subject: 'Delivery attempt failure',
    text: 'Delivery to user@example.com deferred: connection timeout.',
  })
  defs.push({
    at: t(9, 25), from: '"Grafana" <alerts@grafana.acme.dev>', to: ['team@acme.dev'],
    subject: '[FIRING] API p95 latency > 800ms',
    text: 'Alert: api.p95 > 800ms for 10m on staging. Runbook: runbook.acme.dev/latency',
    html: '<p>🔴 <b>FIRING</b>: api.p95 &gt; 800ms for 10m (staging)</p><p><a href="https://runbook.acme.dev/latency">Runbook</a></p>',
    xHeaders: { 'X-MailCollect': 'team-thread' },
  })
  defs.push({
    at: t(12, 8), from: '"Security" <security@acme.dev>', to: ['admin@mailcollect.dev'],
    subject: 'New API token created',
    text: 'Token mc_demo_al… created by alice@acme.dev.',
  })
  defs.push({
    at: t(14, 55), from: '"Phish Patrol" <bounce@phishing.example>', to: ['team@acme.dev'],
    subject: 'URGENT: verify your account NOW!!!',
    text: 'Click http://phishing.example/steal to verify your account immediately.',
    html: '<a href="http://phishing.example/steal">VERIFY NOW</a>',
  })
  defs.push({
    at: t(18, 19), from: '"Support Acme" <support@acme.dev>', to: ['bob@acme.dev'],
    subject: 'Ticket #4512 — CSV export broken on Safari',
    text: 'Customer reports CSV export downloads as .txt on Safari 18.',
    html: '<p>Ticket <b>#4512</b>: CSV export downloads as .txt on Safari 18.</p>',
    attachments: [{ id: 'att_csv_1', filename: 'ticket-4512-export.csv', mimeType: 'text/csv', dataB64: CSV_B64 }],
    xHeaders: { 'X-Project-ID': 'acme-web' },
  })
  defs.push({
    at: t(26, 3), from: '"UI Weekly" <digest@uiweekly.dev>', to: ['news@acme.dev'],
    subject: 'Issue 342 — Design tokens, container queries',
    text: 'This week: design tokens at scale, container queries in email, and a Mailtrap teardown.',
    html: '<div><h2>UI Weekly #342</h2><ul><li>Design tokens at scale</li><li>Container queries</li></ul><img src="https://cdn.uiweekly.dev/banner.png" alt="banner"></div>',
  })
  defs.push({
    at: t(29, 44), from: '"Calendar" <calendar@acme.dev>', to: ['alice@acme.dev', 'bob@acme.dev', 'carol@acme.dev'],
    subject: 'Invitation: Sprint retro — Room 4B',
    text: 'You have been invited: Sprint retro, Dec 16, 15:00-15:45, Room 4B.',
    xHeaders: { 'X-MailCollect': 'team-thread' },
  })
  defs.push({
    at: t(35, 11), from: '"CI" <ci@acme.dev>', to: ['alice@acme.dev'],
    subject: 'CI: nightly visual regression — 3 diffs',
    text: 'Nightly visual regression found 3 new diffs on checkout pages.',
    html: '<p>3 new visual diffs: <code>/checkout</code>, <code>/receipt</code>, <code>/invoice</code></p>',
    xHeaders: { 'X-MailCollect': 'dev-tooling' },
  })
  defs.push({
    at: t(44, 27), from: '"No-reply" <noreply@legacy.acme.dev>', to: ['ops@acme.dev'],
    subject: 'Daily digest',
    text: 'Orders: 128 · Signups: 34 · Errors: 2',
  })

  // -- generated bulk (deterministic templates, 20 msgs) --
  const bulk = [
    { from: '"Webhook Tester" <hooks@hookbin.dev>', subj: 'Ping %d from hookbin' },
    { from: '"Password Reset" <no-reply@acme.dev>', subj: 'Your reset code: 48%d10' },
    { from: '"Order Confirm" <orders@acme.dev>', subj: 'Order #%d confirmed' },
    { from: '"Lint Bot" <lint@acme.dev>', subj: 'Style check report #%d' },
    { from: '"Feature Flags" <flags@acme.dev>', subj: 'Flag "checkout-v2" toggled (%d)' },
    { from: '"DB Backup" <backup@acme.dev>', subj: 'Backup completed: db-%d.dump' },
  ]
  bulk.forEach((b, bi) => {
    for (let i = 1; i <= Math.ceil(20 / bulk.length) + 1; i++) {
      const k = bi * 4 + i
      defs.push({
        at: t(3 + k * 2.5, k * 7),
        from: b.from,
        to: [bi % 2 === 0 ? 'alice@acme.dev' : 'bob@acme.dev'],
        subject: b.subj.replace('%d', String(100 + k)),
        text: `Auto-generated capture ${k}. Subject: ${b.subj.replace('%d', String(100 + k))}`,
        html: i % 2 === 0 ? `<p>Auto-generated capture ${k}</p><img src="https://pixel.example/${k}.gif" alt="">` : null,
        xHeaders: k % 3 === 0 ? { 'X-MailCollect': 'dev-tooling' } : undefined,
      })
    }
  })

  defs.push({
    at: t(7, 30), from: '"QA" <qa@acme.dev>', to: ['alice@acme.dev'],
    subject: 'Screenshot regression pack + notes',
    text: 'Packing the regression screenshots plus QA notes for the sprint demo.',
    attachments: [
      { id: 'att_png_1', filename: 'checkout-mobile.png', mimeType: 'image/png', dataB64: PNG_1X1 },
      { id: 'att_txt_1', filename: 'qa-notes.txt', mimeType: 'text/plain', dataB64: TXT_B64 },
    ],
    xHeaders: { 'X-MailCollect': 'dev-tooling' },
  })

  defs.push({
    at: t(52, 9), from: '"Internal HR" <hr@acme.dev>', to: ['admin@mailcollect.dev'],
    subject: 'Confidential: compensation review summary',
    text: 'Internal-only summary. No visibility rule matches this message (admin-only default).',
  })

  // -- realize defs into StoredMessage --
  for (const def of defs) {
    const headers = buildHeaders(def)
    const raw = buildRaw(def, headers)
    messages.push({
      id: `msg_${String(messages.length + 1).padStart(3, '0')}`,
      receivedAt: def.at,
      from: def.from,
      to: def.to,
      cc: def.cc ?? [],
      bcc: [],
      subject: def.subject,
      messageId: def.messageId ?? null,
      inReplyTo: def.inReplyTo ?? null,
      references: def.references ?? [],
      textBody: def.text ?? null,
      htmlBody: def.html ?? null,
      headers,
      attachments: def.attachments ?? [],
      raw,
      snippet: snippetOf(def),
    })
  }
  // newest-first storage makes list paging read naturally
  messages.sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))

  // -- per-user state --
  const states: Db['states'] = {}
  for (const u of users) {
    const perUser: Record<string, UserState> = {}
    messages.forEach((m, idx) => {
      perUser[m.id] = {
        read: (idx + (u.id === 'u_alice' ? 1 : 0)) % 3 !== 0,
        deleted: false,
        starred: [2, 7, 15, 29].includes(idx),
        // L3 parity with the real backend: ingest grants Inbox membership, so
        // the Inbox VIEW is membership-based and a folder-ids REPLACE (move)
        // that drops the Inbox id leaves the Inbox view (not just "archive").
        folderIds: [`f_${u.id}_inbox`],
      }
    })
    // archived + deleted samples
    if (perUser['msg_005']) perUser['msg_005'].folderIds.push(`f_${u.id}_archive`)
    if (perUser['msg_018']) perUser['msg_018'].folderIds.push(`f_${u.id}_archive`)
    if (u.id === 'anonymous' && perUser['msg_033']) perUser['msg_033'].deleted = true
    if (u.id === 'anonymous' && perUser['msg_009']) perUser['msg_009'].folderIds.push('lbl_anon_verify')
    if (u.id === 'u_alice') {
      if (perUser['msg_019']) perUser['msg_019'].folderIds.push('lbl_alice_news')
      if (perUser['msg_011']) perUser['msg_011'].folderIds.push('lbl_alice_ci')
    }
    if (u.id === 'u_bob' && perUser['msg_017']) perUser['msg_017'].folderIds.push('lbl_bob_finance')
    states[u.id] = perUser
  }

  const prefs: Record<string, Prefs> = {}
  for (const u of users) prefs[u.id] = { ...DEFAULT_PREFS }

  const rules: VisibilityRule[] = [
    {
      id: 'rule_seed_allow_all',
      kind: 'allow',
      targets: [{ kind: 'anonymous' }],
      match: { logic: 'ALL', conditions: [{ field: { kind: 'from' }, op: 'contains', value: '' }] },
      enabled: true,
    },
    {
      id: 'rule_allow_dev_group',
      kind: 'allow',
      targets: [{ kind: 'group', groupId: 'g_devs' }],
      match: {
        logic: 'ANY',
        conditions: [
          { field: { kind: 'header', name: 'X-MailCollect' }, op: 'contains', value: 'dev' },
          { field: { kind: 'from' }, op: 'contains', value: 'acme.dev' },
        ],
      },
      enabled: true,
    },
    {
      id: 'rule_deny_phish_anon',
      kind: 'deny',
      targets: [{ kind: 'anonymous' }],
      match: { logic: 'ANY', conditions: [{ field: { kind: 'from' }, op: 'contains', value: 'phishing.example' }] },
      enabled: true,
    },
    {
      id: 'rule_allow_project_alice',
      kind: 'allow',
      targets: [{ kind: 'user', userId: 'u_alice' }],
      match: {
        logic: 'ALL',
        conditions: [{ field: { kind: 'header', name: 'X-Project-ID' }, op: 'equals', value: 'acme-web' }],
      },
      enabled: true,
    },
  ]

  const filters: MessageFilter[] = [
    {
      id: 'flt_alice_1', userId: 'u_alice', order: 0, stop: false,
      match: { logic: 'ANY', conditions: [{ field: { kind: 'from' }, op: 'contains', value: 'stripe.com' }] },
      actions: [{ type: 'star' }],
    },
    {
      id: 'flt_alice_2', userId: 'u_alice', order: 1, stop: false,
      match: {
        logic: 'ALL',
        conditions: [
          { field: { kind: 'subject' }, op: 'contains', value: 'CI' },
          { field: { kind: 'from' }, op: 'contains', value: 'github.com' },
        ],
      },
      actions: [{ type: 'markRead' }, { type: 'moveTo', folderIds: ['lbl_alice_ci'] }],
    },
  ]

  const webhooks: Webhook[] = [
    { id: 'wh_acme', url: 'https://hooks.acme.dev/mail-collect', binding: { kind: 'rule', ruleId: 'rule_seed_allow_all' }, hasSecret: true, maxAttempts: 5, enabled: true, status: 'active', createdAt: '2026-12-02T10:00:00Z', updatedAt: '2026-12-10T08:00:00Z' },
    { id: 'wh_local', url: 'http://localhost:4000/ingest', binding: { kind: 'user', userId: 'u_alice' }, hasSecret: false, maxAttempts: 3, enabled: false, status: 'active', createdAt: '2026-12-05T14:30:00Z', updatedAt: '2026-12-11T09:15:00Z' },
  ]
  const deliveries: WebhookDelivery[] = [
    { id: 'dlv_1', webhookId: 'wh_acme', messageId: messages[0]?.id ?? null, attempt: 1, statusCode: 200, status: 'ok', error: null, durationMs: 38, createdAt: t(0, 10)  },
    { id: 'dlv_2', webhookId: 'wh_acme', messageId: messages[1]?.id ?? null, attempt: 1, statusCode: 204, status: 'ok', error: null, durationMs: 38, createdAt: t(1, 20)  },
    { id: 'dlv_3', webhookId: 'wh_acme', messageId: messages[2]?.id ?? null, attempt: 3, statusCode: 503, status: 'pending', error: null, durationMs: 91, createdAt: t(3, 15)  },
    { id: 'dlv_4', webhookId: 'wh_acme', messageId: messages[3]?.id ?? null, attempt: 3, statusCode: 503, status: 'failed', error: 'upstream 503 after 3 attempts', durationMs: 210, createdAt: t(3, 12)  },
    { id: 'dlv_5', webhookId: 'wh_local', messageId: messages[4]?.id ?? null, attempt: 1, statusCode: null, status: 'failed', error: 'connection refused', durationMs: 210, createdAt: t(6, 40)  },
    { id: 'dlv_6', webhookId: 'wh_acme', messageId: messages[5]?.id ?? null, attempt: 1, statusCode: 200, status: 'ok', error: null, durationMs: 38, createdAt: t(9, 5)  },
  ]
  const audit: AuditEntry[] = [
    { id: 'aud_1', at: '2026-12-02T10:00:00Z', actorEmail: 'admin@mailcollect.dev', action: 'webhook.create', target: 'https://hooks.acme.dev/mail-collect' },
    { id: 'aud_2', at: '2026-12-03T09:12:00Z', actorEmail: 'admin@mailcollect.dev', action: 'rule.create', target: 'rule_deny_phish_anon' },
    { id: 'aud_3', at: '2026-12-05T14:30:00Z', actorEmail: 'admin@mailcollect.dev', action: 'webhook.create', target: 'http://localhost:4000/ingest' },
    { id: 'aud_4', at: '2026-12-08T11:05:00Z', actorEmail: 'admin@mailcollect.dev', action: 'user.create', target: 'bob@acme.dev' },
    { id: 'aud_5', at: '2026-12-09T16:40:00Z', actorEmail: 'admin@mailcollect.dev', action: 'group.update', target: 'developers' },
    { id: 'aud_6', at: '2026-12-11T08:30:00Z', actorEmail: 'admin@mailcollect.dev', action: 'rule.update', target: 'rule_allow_dev_group' },
    { id: 'aud_7', at: '2026-12-12T13:22:00Z', actorEmail: 'admin@mailcollect.dev', action: 'settings.update', target: 'linkCheckEnabled=true' },
    { id: 'aud_8', at: '2026-12-13T17:01:00Z', actorEmail: 'admin@mailcollect.dev', action: 'token.create', target: 'ci-pipeline' },
  ]

  const settings: AdminSettings = {
    retentionDays: null,
    maxMessageCount: null,
    maxStoreSizeMb: null,
    anonymousEnabled: true,
    seededAllowAllActive: true,
    linkCheckEnabled: true,
  }

  const tokens: Db['tokens'] = [
    {
      token: 'mc_demo_admin', userId: 'u_admin',
      info: { id: 'tok_admin', label: 'demo-admin', prefix: 'mc_demo_ad…', createdAt: '2026-12-01T00:00:00Z', expiresAt: null },
    },
    {
      token: 'mc_demo_alice', userId: 'u_alice',
      info: { id: 'tok_alice', label: 'demo-alice', prefix: 'mc_demo_al…', createdAt: '2026-12-01T00:00:00Z', expiresAt: '2027-01-01T00:00:00Z' },
    },
  ]

  return {
    users, groups, folders, messages, states, prefs, rules, filters,
    webhooks, deliveries, audit, settings,
    sessions: {}, revoked: [], tokens, seq: 0, ingestTemplate: 0,
  }
}

// ---------- simulated ingest templates ----------
export const INGEST_TEMPLATES: Array<Omit<MsgDef, 'at'>> = [
  {
    from: '"Simulator" <sim@acme.dev>', to: ['alice@acme.dev'],
    subject: 'Simulated arrival #%d',
    text: 'This message was injected by the mock ingest simulator to exercise WebSocket push.',
    html: '<p>Injected by the mock ingest simulator. <b>WebSocket push test #%d.</b></p>',
    xHeaders: { 'X-MailCollect': 'dev-tooling' },
  },
  {
    from: '"Stripe" <noreply@stripe.com>', to: ['billing@acme.dev'],
    subject: 'Payment failed: $42.00 (simulated)',
    text: 'Simulated failed payment for retry testing.',
  },
  {
    from: '"GitHub Actions" <noreply@github.com>', to: ['alice@acme.dev'],
    subject: 'Workflow succeeded: acme/web — sim (run #%d)',
    text: 'Simulated green run.',
    xHeaders: { 'X-MailCollect': 'dev-tooling' },
  },
]
