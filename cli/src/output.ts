// Structured output helpers: --json is single-line machine-parseable JSON on
// stdout; human mode uses tab-separated lines. Status chatter goes to stderr
// and is suppressed by -q/--quiet.
import type { Folder, MessageDetail, MessageSummary } from '@mailcollect/shared'

export function emitJson(data: unknown): void {
  process.stdout.write(JSON.stringify(data) + '\n')
}

export function status(quiet: boolean | undefined, message: string): void {
  if (!quiet) process.stderr.write(message + '\n')
}

export function summaryLine(s: MessageSummary): string {
  const flags = `${s.read ? 'r' : 'u'}${s.starred ? '*' : ' '}${s.hasAttachments ? 'a' : ' '}`
  return `${s.id}\t${s.receivedAt}\t${flags}\t${s.from}\t${s.subject}`
}

export function printSummaries(items: MessageSummary[], total: number, quiet: boolean | undefined): void {
  for (const s of items) process.stdout.write(summaryLine(s) + '\n')
  status(quiet, `${items.length} of ${total} message(s)`)
}

export function folderLine(f: Folder): string {
  return `${f.id}\t${f.system ? '[system]' : '[user]  '}\t${f.name}`
}

export function printDetail(d: MessageDetail): void {
  const out = process.stdout
  out.write(`id:       ${d.id}\n`)
  out.write(`received: ${d.receivedAt}\n`)
  out.write(`from:     ${d.from}\n`)
  out.write(`to:       ${d.to.join(', ')}\n`)
  if (d.cc.length) out.write(`cc:       ${d.cc.join(', ')}\n`)
  if (d.bcc.length) out.write(`bcc:      ${d.bcc.join(', ')}\n`)
  out.write(`subject:  ${d.subject}\n`)
  if (d.attachments.length) {
    out.write(`files:    ${d.attachments.map(a => `${a.filename} (${a.size}B)`).join(', ')}\n`)
  }
  out.write('\n')
  out.write(d.textBody ?? d.htmlBody ?? '(no text body)')
  out.write('\n')
}

/** Admin passthrough output: scalars as key/value lines, nested values as JSON. */
export function printRecord(value: unknown): void {
  if (value === null || value === undefined) {
    process.stdout.write('ok\n')
    return
  }
  if (Array.isArray(value)) {
    emitJson(value)
    return
  }
  if (typeof value !== 'object') {
    process.stdout.write(String(value) + '\n')
    return
  }
  for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
    process.stdout.write(`${key}: ${typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v)}\n`)
  }
}
