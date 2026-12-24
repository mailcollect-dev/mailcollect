// SqlPushStore — full Web Push subscriptions (post-v1 item, migration 0008).
// One row per browser subscription; criteria_json carries the per-user filter
// (all visible messages, or only messages matching fromContains/subjectContains).
import { sql } from 'drizzle-orm'
import { PushCriteria } from '@mailcollect/shared'
import type { Db } from './db.js'
import type { StorageSchema } from './schema/types.js'
import { bare, excl } from './sql-dialect.js'
import { newId, nowIso } from './ids.js'
import { parseJsonColumn } from './visibility.js'

export interface PushSubscriptionRecord {
  id: string
  userId: string
  endpoint: string
  p256dh: string
  auth: string
  criteria: PushCriteria
  createdAt: string
}

function toRecord(row: Record<string, unknown>): PushSubscriptionRecord {
  const parsed = PushCriteria.safeParse(parseJsonColumn(row.criteria_json) ?? { mode: 'all' })
  return {
    id: String(row.id),
    userId: String(row.user_id),
    endpoint: String(row.endpoint),
    p256dh: String(row.p256dh),
    auth: String(row.auth),
    criteria: parsed.success ? parsed.data : { mode: 'all' },
    createdAt: String(row.created_at),
  }
}

export class SqlPushStore {
  constructor(
    private readonly db: Db,
    private readonly schema: StorageSchema,
  ) {}

  private selectSql() {
    const p = this.schema.pushSubscriptions
    return sql`select ${p.id} as id, ${p.userId} as user_id, ${p.endpoint} as endpoint,
                      ${p.p256dh} as p256dh, ${p.auth} as auth, ${p.criteriaJson} as criteria_json,
                      ${p.createdAt} as created_at from ${p}`
  }

  async listAll(): Promise<PushSubscriptionRecord[]> {
    const rows = await this.db.all(sql`${this.selectSql()} order by ${this.schema.pushSubscriptions.createdAt}`)
    return rows.map((r) => toRecord(r as Record<string, unknown>))
  }

  async listForUser(userId: string): Promise<PushSubscriptionRecord[]> {
    const p = this.schema.pushSubscriptions
    const rows = await this.db.all(
      sql`select ${p.id} as id, ${p.userId} as user_id, ${p.endpoint} as endpoint,
                 ${p.p256dh} as p256dh, ${p.auth} as auth, ${p.criteriaJson} as criteria_json,
                 ${p.createdAt} as created_at from ${p} where ${p.userId} = ${userId} order by ${p.createdAt}`,
    )
    return rows.map((r) => toRecord(r as Record<string, unknown>))
  }

  async countForUser(userId: string): Promise<number> {
    const p = this.schema.pushSubscriptions
    const row = await this.db.get(
      sql`select count(*) as c from ${p} where ${p.userId} = ${userId}`,
    )
    return Number(row?.c ?? 0)
  }

  async findByEndpoint(endpoint: string): Promise<PushSubscriptionRecord | null> {
    const p = this.schema.pushSubscriptions
    const row = await this.db.get(
      sql`select ${p.id} as id, ${p.userId} as user_id, ${p.endpoint} as endpoint,
                 ${p.p256dh} as p256dh, ${p.auth} as auth, ${p.criteriaJson} as criteria_json,
                 ${p.createdAt} as created_at from ${p} where ${p.endpoint} = ${endpoint}`,
    )
    return row ? toRecord(row as Record<string, unknown>) : null
  }

  /** Insert or refresh a subscription endpoint (owner + keys + criteria). */
  async upsert(input: {
    userId: string
    endpoint: string
    p256dh: string
    auth: string
    criteria: PushCriteria
  }): Promise<PushSubscriptionRecord> {
    const p = this.schema.pushSubscriptions
    const id = newId('psh')
    const at = nowIso()
    await this.db.run(
      sql`insert into ${p} (${bare(p.id)}, ${bare(p.userId)}, ${bare(p.endpoint)}, ${bare(p.p256dh)}, ${bare(p.auth)}, ${bare(p.criteriaJson)}, ${bare(p.createdAt)})
          values (${id}, ${input.userId}, ${input.endpoint}, ${input.p256dh}, ${input.auth}, ${JSON.stringify(input.criteria)}, ${at})
          on conflict (${bare(p.endpoint)}) do update set
            ${bare(p.userId)} = ${excl(p.userId)},
            ${bare(p.p256dh)} = ${excl(p.p256dh)},
            ${bare(p.auth)} = ${excl(p.auth)},
            ${bare(p.criteriaJson)} = ${excl(p.criteriaJson)}`,
    )
    return {
      id,
      userId: input.userId,
      endpoint: input.endpoint,
      p256dh: input.p256dh,
      auth: input.auth,
      criteria: input.criteria,
      createdAt: at,
    }
  }

  async updateCriteriaForUser(userId: string, criteria: PushCriteria): Promise<number> {
    const p = this.schema.pushSubscriptions
    const res = await this.db.run(
      sql`update ${p} set ${bare(p.criteriaJson)} = ${JSON.stringify(criteria)} where ${p.userId} = ${userId}`,
    )
    return res.changes
  }

  async deleteByEndpointForUser(userId: string, endpoint: string): Promise<boolean> {
    const p = this.schema.pushSubscriptions
    const res = await this.db.run(
      sql`delete from ${p} where ${p.userId} = ${userId} and ${p.endpoint} = ${endpoint}`,
    )
    return res.changes > 0
  }

  /** Worker cleanup for gone endpoints (HTTP 404/410). */
  async deleteByEndpoint(endpoint: string): Promise<void> {
    const p = this.schema.pushSubscriptions
    await this.db.run(sql`delete from ${p} where ${p.endpoint} = ${endpoint}`)
  }
}
