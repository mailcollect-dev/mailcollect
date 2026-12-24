// SqlNamespaceStore — multiple inboxes / namespaces (post-v1 item).
//
// A namespace is an isolated message store + visibility-rule set. Messages,
// visibility rules and webhooks carry a namespace_id (migration 0006); SMTP
// RCPT TO domains listed in a namespace's recipientDomains route new mail into
// it (unmatched recipients land in the always-present 'default' namespace).
// Access: admins see every namespace; every identity may use 'default';
// non-default namespaces require a namespace_members row.
import { sql } from 'drizzle-orm'
import type { NamespaceView } from '@mailcollect/shared'
import type { Db } from './db.js'
import type { StorageSchema } from './schema/types.js'
import { bare, excl } from './sql-dialect.js'
import { newId, nowIso } from './ids.js'

function parseDomains(value: unknown): string[] {
  let raw = value
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw) as unknown
    } catch {
      return []
    }
  }
  if (!Array.isArray(raw)) return []
  return raw.filter((d): d is string => typeof d === 'string').map((d) => d.toLowerCase())
}

function toView(row: Record<string, unknown>): NamespaceView {
  return {
    id: String(row.id),
    slug: String(row.slug),
    name: String(row.name),
    recipientDomains: parseDomains(row.recipient_domains_json),
    isDefault: row.is_default === true || row.is_default === 1,
    createdAt: String(row.created_at),
  }
}

export interface NamespaceResolveViewer {
  userId: string
  role: 'admin' | 'user'
}

export class SqlNamespaceStore {
  constructor(
    private readonly db: Db,
    private readonly schema: StorageSchema,
  ) {}

  private selectSql() {
    const n = this.schema.namespaces
    return sql`select ${n.id} as id, ${n.slug} as slug, ${n.name} as name,
                      ${n.recipientDomainsJson} as recipient_domains_json, ${n.isDefault} as is_default,
                      ${n.createdAt} as created_at from ${n}`
  }

  async list(): Promise<NamespaceView[]> {
    const rows = await this.db.all(sql`${this.selectSql()} order by ${this.schema.namespaces.createdAt}, ${this.schema.namespaces.id}`)
    return rows.map((r) => toView(r as Record<string, unknown>))
  }

  async getBySlug(slug: string): Promise<NamespaceView | null> {
    const n = this.schema.namespaces
    const row = await this.db.get(
      sql`select ${n.id} as id, ${n.slug} as slug, ${n.name} as name,
                 ${n.recipientDomainsJson} as recipient_domains_json, ${n.isDefault} as is_default,
                 ${n.createdAt} as created_at from ${n} where ${n.slug} = ${slug}`,
    )
    return row ? toView(row as Record<string, unknown>) : null
  }

  async getById(id: string): Promise<NamespaceView | null> {
    const n = this.schema.namespaces
    const row = await this.db.get(
      sql`select ${n.id} as id, ${n.slug} as slug, ${n.name} as name,
                 ${n.recipientDomainsJson} as recipient_domains_json, ${n.isDefault} as is_default,
                 ${n.createdAt} as created_at from ${n} where ${n.id} = ${id}`,
    )
    return row ? toView(row as Record<string, unknown>) : null
  }

  async create(input: { slug: string; name: string; recipientDomains?: string[] }): Promise<NamespaceView> {
    const n = this.schema.namespaces
    const id = newId('ns')
    const at = nowIso()
    const domains = (input.recipientDomains ?? []).map((d) => d.toLowerCase())
    await this.db.run(
      sql`insert into ${n} (${bare(n.id)}, ${bare(n.slug)}, ${bare(n.name)}, ${bare(n.recipientDomainsJson)}, ${bare(n.isDefault)}, ${bare(n.createdAt)})
          values (${id}, ${input.slug}, ${input.name}, ${JSON.stringify(domains)}, ${false}, ${at})`,
    )
    return { id, slug: input.slug, name: input.name, recipientDomains: domains, isDefault: false, createdAt: at }
  }

  async update(id: string, patch: { name?: string; recipientDomains?: string[] }): Promise<NamespaceView | null> {
    const current = await this.getById(id)
    if (!current) return null
    const n = this.schema.namespaces
    const name = patch.name ?? current.name
    const domains = patch.recipientDomains ? patch.recipientDomains.map((d) => d.toLowerCase()) : current.recipientDomains
    await this.db.run(
      sql`update ${n} set ${bare(n.name)} = ${name}, ${bare(n.recipientDomainsJson)} = ${JSON.stringify(domains)}
          where ${n.id} = ${id}`,
    )
    return { ...current, name, recipientDomains: domains }
  }

  async countMessages(namespaceId: string): Promise<number> {
    const m = this.schema.messages
    const row = await this.db.get(sql`select count(*) as c from ${m} where ${m.namespaceId} = ${namespaceId}`)
    return Number(row?.c ?? 0)
  }

  /** Delete a non-default namespace with its rules/webhooks/memberships (messages must be empty). */
  async remove(id: string): Promise<boolean> {
    const current = await this.getById(id)
    if (!current || current.isDefault) return false
    const w = this.schema.webhooks
    const r = this.schema.visibilityRules
    const nm = this.schema.namespaceMembers
    const n = this.schema.namespaces
    await this.db.transaction(async (tx) => {
      await tx.run(sql`delete from ${w} where ${w.namespaceId} = ${id}`)
      await tx.run(sql`delete from ${r} where ${r.namespaceId} = ${id}`)
      await tx.run(sql`delete from ${nm} where ${nm.namespaceId} = ${id}`)
      await tx.run(sql`delete from ${n} where ${n.id} = ${id}`)
    })
    return true
  }

  async listMembers(namespaceId: string): Promise<string[]> {
    const nm = this.schema.namespaceMembers
    const rows = await this.db.all(
      sql`select ${nm.userId} as user_id from ${nm} where ${nm.namespaceId} = ${namespaceId} order by ${nm.userId}`,
    )
    return rows.map((r) => String(r.user_id))
  }

  async setMembers(namespaceId: string, userIds: string[]): Promise<void> {
    const nm = this.schema.namespaceMembers
    const unique = [...new Set(userIds.filter((u) => typeof u === 'string' && u.length > 0))]
    await this.db.transaction(async (tx) => {
      await tx.run(sql`delete from ${nm} where ${nm.namespaceId} = ${namespaceId}`)
      for (const userId of unique) {
        await tx.run(
          sql`insert into ${nm} (${bare(nm.namespaceId)}, ${bare(nm.userId)}) values (${namespaceId}, ${userId})
              on conflict (${bare(nm.namespaceId)}, ${bare(nm.userId)}) do nothing`,
        )
      }
    })
  }

  async isMember(userId: string, namespaceId: string): Promise<boolean> {
    const nm = this.schema.namespaceMembers
    const row = await this.db.get(
      sql`select 1 as ok from ${nm} where ${nm.namespaceId} = ${namespaceId} and ${nm.userId} = ${userId}`,
    )
    return row !== undefined
  }

  canAccess(viewer: NamespaceResolveViewer, ns: NamespaceView): boolean {
    return viewer.role === 'admin' || ns.isDefault
  }

  /** Namespaces a viewer may use: admins see all; others see 'default' + memberships. */
  async accessibleFor(viewer: NamespaceResolveViewer): Promise<NamespaceView[]> {
    const all = await this.list()
    if (viewer.role === 'admin') return all
    const nm = this.schema.namespaceMembers
    const rows = await this.db.all(sql`select ${nm.namespaceId} as namespace_id from ${nm} where ${nm.userId} = ${viewer.userId}`)
    const memberOf = new Set(rows.map((r) => String(r.namespace_id)))
    return all.filter((ns) => ns.isDefault || memberOf.has(ns.id))
  }

  /** True when `userId` may read messages in `namespaceId`. */
  async canUserAccess(userId: string, namespaceId: string): Promise<boolean> {
    const ns = await this.getById(namespaceId)
    if (!ns) return false
    if (ns.isDefault) return true
    const u = this.schema.users
    const row = await this.db.get(sql`select ${u.role} as role from ${u} where ${u.id} = ${userId}`)
    if (row && row.role === 'admin') return true
    return this.isMember(userId, namespaceId)
  }

  /** SMTP routing: first non-default namespace whose recipient domain matches an RCPT TO address. */
  async resolveByRecipients(recipients: string[]): Promise<string> {
    const all = await this.list()
    if (all.length <= 1) return 'default'
    const domains = new Set<string>()
    for (const rcpt of recipients) {
      const at = rcpt.lastIndexOf('@')
      if (at > 0) domains.add(rcpt.slice(at + 1).trim().toLowerCase().replace(/[>\s]+$/, ''))
    }
    for (const ns of all) {
      if (ns.isDefault) continue
      if (ns.recipientDomains.some((d) => domains.has(d))) return ns.id
    }
    return 'default'
  }
}
