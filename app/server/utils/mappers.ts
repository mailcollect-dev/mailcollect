import type { MessageDetail, MessageSummary } from '@mailcollect/shared'
import type { StoredMessage, UserRecord } from './seed'
import type { MockUserRef } from '#shared/types'
import { db } from './store'

export function toSummary(msg: StoredMessage, userId: string): MessageSummary {
  const st = db().states[userId]?.[msg.id]
  return {
    id: msg.id,
    receivedAt: msg.receivedAt,
    from: msg.from,
    to: msg.to,
    subject: msg.subject,
    snippet: msg.snippet,
    hasAttachments: msg.attachments.length > 0,
    size: msg.raw.length,
    read: st?.read ?? false,
    starred: st?.starred ?? false,
    folderIds: st?.folderIds ?? [],
  }
}

export function toDetail(msg: StoredMessage, userId: string): MessageDetail {
  return {
    ...toSummary(msg, userId),
    cc: msg.cc,
    bcc: msg.bcc,
    messageId: msg.messageId,
    inReplyTo: msg.inReplyTo,
    references: msg.references,
    textBody: msg.textBody,
    htmlBody: msg.htmlBody,
    headers: msg.headers,
    attachments: msg.attachments.map(a => ({
      id: a.id, filename: a.filename, mimeType: a.mimeType, size: Math.ceil(a.dataB64.length * 3 / 4),
    })),
  }
}

export function toUserRef(u: UserRecord): MockUserRef {
  return {
    id: u.id, email: u.email, name: u.name, role: u.role,
    enabled: u.enabled, createdAt: u.createdAt, hasPassword: u.password !== '',
  }
}

export function sessionUser(u: UserRecord) {
  return { id: u.id, email: u.email, name: u.name, role: u.role }
}
