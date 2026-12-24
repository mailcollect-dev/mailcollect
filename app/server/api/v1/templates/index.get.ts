import { db } from '../../../utils/store'
import { templateSignature } from '../../../utils/template'

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const groups = new Map<string, { templateId: string; label: string; senderDomain: string | null; messageIds: string[] }>()
  for (const m of db().messages) {
    const sig = templateSignature({ from: m.from, subject: m.subject, htmlBody: m.htmlBody, bodyText: m.textBody })
    const g = groups.get(sig.templateId) ?? { ...sig, messageIds: [] }
    g.messageIds.push(m.id)
    groups.set(sig.templateId, g)
  }
  return {
    groups: [...groups.values()]
      .filter(g => g.messageIds.length >= 2)
      .map(g => ({ ...g, count: g.messageIds.length })),
  }
})
