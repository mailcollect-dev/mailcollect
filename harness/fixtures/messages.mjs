// Core fixture set (ARCHITECTURE §4: ~40 messages with edge cases):
// html / text / multipart-alternative, attachments, threaded chains,
// duplicate Message-ID pair, unicode + RTL subjects. Every produced record
// is validated against the shared zod contract (MessageSummary/MessageDetail).
import {
  MessageSummary, MessageDetail,
} from '@mailcollect/shared'
import { rng, pick, at } from './seed.mjs'

// deterministic attachment payloads (no random bytes — byte-stable across runs)
export const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)
export const CSV_BYTES = Buffer.from('id,name\n1,fixture-widget\n2,fixture-gadget\n')
export const PDF_BYTES = Buffer.from('%PDF-1.4\n% fixture placeholder\n', 'utf8')

function headersFor(m) {
  const h = [
    { name: 'From', value: m.from },
    { name: 'To', value: m.to.join(', ') },
  ]
  if (m.cc.length) h.push({ name: 'Cc', value: m.cc.join(', ') })
  h.push(
    { name: 'Subject', value: m.subject },
    { name: 'Date', value: m.receivedAt },
    { name: 'Message-ID', value: m.messageId ?? '<none>' },
  )
  if (m.inReplyTo) h.push({ name: 'In-Reply-To', value: m.inReplyTo })
  if (m.references.length) h.push({ name: 'References', value: m.references.join(' ') })
  h.push({ name: 'MIME-Version', value: '1.0' })
  if (m.xMailer) h.push({ name: 'X-Mailer', value: m.xMailer })
  return h
}

/** Minimal RFC-822-ish source for GET /messages/:id/raw (harness stub). */
export function buildRaw(detail) {
  const lines = headersFor(detail).map(h => `${h.name}: ${h.value}`)
  const hasBoth = detail.textBody != null && detail.htmlBody != null
  if (hasBoth) {
    lines.push('Content-Type: multipart/alternative; boundary="fx-alt-42"')
    lines.push('', '--fx-alt-42', 'Content-Type: text/plain; charset=utf-8', '', detail.textBody)
    lines.push('', '--fx-alt-42', 'Content-Type: text/html; charset=utf-8', '', detail.htmlBody)
    lines.push('', '--fx-alt-42--')
  } else if (detail.textBody != null) {
    lines.push('Content-Type: text/plain; charset=utf-8', '', detail.textBody)
  } else if (detail.htmlBody != null) {
    lines.push('Content-Type: text/html; charset=utf-8', '', detail.htmlBody)
  }
  for (const a of detail.attachments) {
    lines.push(
      '', `--fx-top-42`, `Content-Type: ${a.mimeType}; name="${a.filename}"`,
      'Content-Transfer-Encoding: base64',
      `Content-Disposition: attachment; filename="${a.filename}"`, '',
      (a.bytes ?? Buffer.alloc(0)).toString('base64'),
    )
  }
  if (detail.attachments.length) lines.push('', '--fx-top-42--')
  return lines.join('\r\n')
}

function snippetOf(detail) {
  const src = (detail.textBody ?? (detail.htmlBody ?? '').replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ').trim()
  return src.slice(0, 110)
}

/**
 * Build the core fixture message set.
 * @returns {{ details: MessageDetail[] }} details carry attachment bytes
 *   (non-contract field `bytes`, stripped by the API layer; `size` is contract).
 */
export function coreMessages() {
  const rand = rng()
  /** @type {MessageDetail[]} */
  const out = []
  let n = 0
  const mid = (slug) => `<${slug}-${String(++n).padStart(2, '0')}-42@mailcollect.test>`

  function add(def) {
    const detail = {
      id: `fx_${String(out.length + 1).padStart(3, '0')}`,
      receivedAt: at(def.atSec),
      from: def.from,
      to: def.to,
      cc: def.cc ?? [],
      bcc: def.bcc ?? [],
      subject: def.subject,
      messageId: def.messageId ?? null,
      inReplyTo: def.inReplyTo ?? null,
      references: def.references ?? [],
      textBody: def.text ?? null,
      htmlBody: def.html ?? null,
      headers: [],
      attachments: (def.attachments ?? []).map(a => ({
        id: a.id, filename: a.filename, mimeType: a.mimeType,
        size: a.bytes.length, bytes: a.bytes,
      })),
      hasAttachments: (def.attachments?.length ?? 0) > 0,
      size: 0,
      read: def.read ?? false,
      starred: def.starred ?? false,
      folderIds: def.folderIds ?? [],
      xMailer: def.xMailer,
    }
    detail.headers = headersFor(detail)
    // contract size: raw source byte length
    detail.size = Buffer.byteLength(buildRaw(detail), 'utf8')
    detail.snippet = snippetOf(detail)
    MessageDetail.parse(stripBytes(detail)) // contract validation gate
    out.push(detail)
    return detail
  }

  // ---- threaded chain (5 messages, In-Reply-To + References) ----
  const chain = []
  const speakers = [
    '"Carol Vega" <carol@mailcollect.test>',
    '"Dev Bot" <bot@mailcollect.test>',
    '"Ada Root" <admin@mailcollect.test>',
    '"Sam User" <user@mailcollect.test>',
    '"Carol Vega" <carol@mailcollect.test>',
  ]
  for (let i = 0; i < 5; i++) {
    const id = mid(`thread-deploy-${i + 1}`)
    const m = add({
      atSec: 40 * 3600 - i * 1800,
      from: speakers[i],
      to: ['team@mailcollect.test'],
      subject: i === 0 ? 'Deploy checklist v1' : 'Re: Deploy checklist v1',
      messageId: id,
      inReplyTo: i === 0 ? null : chain[i - 1],
      references: chain.slice(),
      text: `Chain message ${i + 1}: deterministic fixture body for harness runs.`,
      html: `<div><p>Chain message ${i + 1}</p></div>`,
      read: i > 1,
      folderIds: i === 0 ? ['fx_folder_archive'] : [],
    })
    chain.push(m.messageId)
  }

  // ---- duplicate Message-ID pair (dev re-send; stored separately) ----
  const dupId = '<welcome-42@mailer.test>'
  add({ atSec: 6 * 3600, from: '"Onboarding" <hello@mailcollect.test>',
    to: ['signup@example.com'], subject: 'Welcome!', messageId: dupId,
    text: 'First send of the welcome mail.', html: '<h1>Welcome!</h1>' })
  add({ atSec: 5 * 3600 + 40, from: '"Onboarding" <hello@mailcollect.test>',
    to: ['signup@example.com'], subject: 'Welcome! (resend)', messageId: dupId,
    text: 'Second send, same Message-ID on purpose.', xMailer: 'Mailer/2.0' })

  // ---- attachment cases ----
  add({ atSec: 3 * 3600, from: '"Billing" <billing@mailcollect.test>',
    to: ['finance@acme.test'], subject: 'Invoice FX-2026-001 (PDF)',
    text: 'Invoice attached.', attachments: [{ id: 'att_pdf_1', filename: 'invoice-fx-2026-001.pdf', mimeType: 'application/pdf', bytes: PDF_BYTES }],
    read: true, starred: true, folderIds: ['fx_folder_finance'] })
  add({ atSec: 2 * 3600 + 300, from: '"QA" <qa@mailcollect.test>',
    to: ['team@mailcollect.test'], subject: 'Regression pack + notes',
    text: 'Screenshot plus CSV notes attached.',
    html: '<p>Screenshot plus CSV notes attached.</p>',
    attachments: [
      { id: 'att_png_1', filename: 'checkout-mobile.png', mimeType: 'image/png', bytes: PNG_1X1 },
      { id: 'att_csv_1', filename: 'notes.csv', mimeType: 'text/csv', bytes: CSV_BYTES },
    ], read: true })

  // ---- text-only / html-only / multipart ----
  add({ atSec: 15 * 60, from: '"CI Bot" <ci@mailcollect.test>',
    to: ['user@mailcollect.test'], subject: 'Build #1042 passed',
    text: 'All 512 tests green in 4m12s.' })
  add({ atSec: 55 * 60, from: '"Newsletter" <news@mailcollect.test>',
    to: ['news@acme.test'], subject: 'Monthly digest — HTML only',
    html: '<div style="font-family:sans-serif"><h2>Digest</h2><img src="https://tracker.test/p.gif" alt=""></div>',
    starred: true })
  add({ atSec: 90 * 60, from: '"Release" <release@mailcollect.test>',
    to: ['team@mailcollect.test'], subject: 'v3.0 changelog (multipart)',
    text: 'Plain-text changelog body.', html: '<h1>Changelog</h1><p>v3.0</p>',
    read: true })

  // ---- unicode / RTL / emoji subjects ----
  add({ atSec: 7200, from: '"Marketing ES" <marketing@mailcollect.test>',
    to: ['news@acme.test'], subject: 'Campaña de Navidad 🎉 — ¡URGENTE!',
    text: 'Texto de la campaña con acentos: á é í ó ú ñ.', html: '<p lang="es">Campaña navideña 🎉</p>' })
  add({ atSec: 9 * 3600, from: '"Marketing AR" <ar@mailcollect.test>',
    to: ['ops@acme.test'], subject: 'تقرير المبيعات الأسبوعي — مراجعة',
    text: 'محتوى عربي لاختبار الاتجاه من اليمين إلى اليسار.',
    html: '<p dir="rtl">تقرير المبيعات</p>', read: true })
  add({ atSec: 11 * 3600, from: '"Marketing HE" <he@mailcollect.test>',
    to: ['ops@acme.test'], subject: 'סקירת חשבון חודשית ✓',
    text: 'בדיקת אימות חשבון מספר 2026-114.', read: true })
  add({ atSec: 13 * 3600, from: '"CI JA" <ci-ja@mailcollect.test>',
    to: ['user@mailcollect.test'], subject: 'ステージング環境の確認依頼 — デプロイ完了',
    text: 'ステージング環境のデプロイが完了しました。', read: true })
  add({ atSec: 30 * 60, from: '"QA Unicode" <qa-u@mailcollect.test>',
    to: ['team@mailcollect.test'], subject: '🧪 naïve café — Ω “smart quotes” ∑ 🇯🇵',
    text: 'Round-trip: é ü 中文 🇯🇵 🔒', read: true })

  // ---- long subject / long body edges ----
  add({ atSec: 14 * 3600, from: '"Alerts" <alerts@mailcollect.test>',
    to: ['ops@acme.test'], subject: 'F'.repeat(78) + ' — [FIRING] api p95 latency > 800ms on staging for 10m',
    text: 'Alert body with many lines:\n' + 'x'.repeat(4000), read: true })

  // ---- deterministic bulk filler (22 more -> 40 total) ----
  const senders = ['hooks@hookbin.test', 'orders@mailcollect.test', 'flags@mailcollect.test', 'backup@mailcollect.test']
  for (let i = 1; i <= 22; i++) {
    const sender = senders[pick(rand, senders.length)]
    add({
      atSec: 3600 + i * 17 * 60 + pick(rand, 600),
      from: `"Bulk ${i}" <${sender}>`,
      to: [`box${(i % 3)}@mailcollect.test`],
      subject: `Fixture capture #${String(100 + i)}`,
      text: `Deterministic bulk capture ${i}.`,
      html: i % 2 === 0 ? `<p>capture ${i}</p>` : null,
      read: i % 3 !== 0,
      starred: i === 5 || i === 17,
      folderIds: i % 7 === 0 ? ['fx_folder_archive'] : [],
    })
  }

  // newest-first, like a real inbox list
  out.sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))
  return out
}

/** Strip non-contract fields before zod validation. */
export function stripBytes(detail) {
  return {
    ...detail,
    headers: detail.headers,
    attachments: detail.attachments.map(({ id, filename, mimeType, size }) => ({ id, filename, mimeType, size })),
  }
}

/** Contract-shaped summary for a fixture detail. */
export function summaryOf(detail) {
  const { cc, bcc, messageId, inReplyTo, references, textBody, htmlBody, headers, attachments, xMailer, ...summary } = detail
  return MessageSummary.parse(summary)
}
