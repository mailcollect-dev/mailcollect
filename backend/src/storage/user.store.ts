// UserStore — users, refresh sessions and API tokens.
//
// Hashing policy (PROJECT_NOTES Security Baseline / ARCHITECTURE §3):
//   - passwords: argon2id with library defaults
//   - API tokens (`mc_<random>`): argon2id with reduced cost — the input is 256-bit random,
//     so the KDF only has to stop a DB dump being usable, while verify() runs on every
//     authenticated request; a small in-process cache keeps the p95 budget intact
//   - refresh secrets: sha256 + constant-time compare (also 256-bit random, rotated on use)
import { hash, verify } from '@node-rs/argon2'
import { sql, type SQL } from 'drizzle-orm'
import type { UserStore } from '../contracts.js'
import type { Db, Logger } from './db.js'
import type { StorageSchema } from './schema/types.js'
import { REFRESH_SESSION_TTL_MS } from './constants.js'
import { newId, nowIso, randomSecret, sha256Hex, constantTimeEqual, newUuid } from './ids.js'
import { toBool, toStr, toStrOrNull } from './rows.js'
import { bare } from './sql-dialect.js'

export interface UserRecord {
  id: string
  email: string
  name: string | null
  role: 'admin' | 'user'
  enabled: boolean
  createdAt: string
}

export interface ApiTokenRecord {
  id: string
  userId: string
  label: string | null
  scope: 'user' | 'admin'
  prefix: string
  createdAt: string
  expiresAt: string | null
  revokedAt: string | null
  lastUsedAt: string | null
}

export interface CreateApiTokenInput {
  label?: string
  scope?: 'user' | 'admin'
  expiresAt?: string | null
}

const TOKEN_PREFIX_LEN = 11 // 'mc_' + 8 random chars, used only to find candidate hashes
const TOKEN_HASH_OPTS = { memoryCost: 4096, timeCost: 1, parallelism: 1, outputLen: 32 }
const VERIFY_CACHE_TTL_MS = 30_000
const VERIFY_CACHE_MAX = 512

interface CacheEntry {
  userId: string
  role: 'admin' | 'user'
  expiresAtMs: number
}

export class SqlUserStore implements UserStore {
  private readonly verifyCache = new Map<string, CacheEntry>()

  constructor(
    private readonly db: Db,
    private readonly schema: StorageSchema,
    private readonly logger?: Logger,
  ) {}

  // ---------------- contract ----------------

  async getUserByEmail(
    email: string,
  ): Promise<{ id: string; email: string; passwordHash: string; role: 'admin' | 'user'; enabled: boolean } | null> {
    const u = this.schema.users
    const row = await this.db.get(
      sql`select ${u.id} as id, ${u.email} as email, ${u.passwordHash} as password_hash,
                ${u.role} as role, ${u.enabled} as enabled
          from ${u} where lower(${u.email}) = lower(${email})`,
    )
    if (!row) return null
    return {
      id: toStr(row.id),
      email: toStr(row.email),
      passwordHash: toStr(row.password_hash),
      role: row.role === 'admin' ? 'admin' : 'user',
      enabled: toBool(row.enabled),
    }
  }

  async createRefreshSession(userId: string, family?: string): Promise<{ tokenId: string; secret: string }> {
    const rs = this.schema.refreshSessions
    const tokenId = newId('rs')
    const secret = randomSecret(32)
    const created = nowIso()
    const expires = new Date(Date.now() + REFRESH_SESSION_TTL_MS).toISOString()
    await this.db.run(
      sql`insert into ${rs} (${bare(rs.tokenId)}, ${bare(rs.userId)}, ${bare(rs.secretHash)}, ${bare(rs.createdAt)}, ${bare(rs.expiresAt)}, ${bare(rs.family)})
          values (${tokenId}, ${userId}, ${sha256Hex(secret)}, ${created}, ${expires}, ${family ?? newId('fam')})`,
    )
    return { tokenId, secret }
  }

  async validateRefreshSession(tokenId: string, secret: string): Promise<{ userId: string; family: string } | null> {
    const rs = this.schema.refreshSessions
    const row = await this.db.get(
      sql`select ${rs.userId} as user_id, ${rs.secretHash} as secret_hash, ${rs.expiresAt} as expires_at,
                ${rs.revokedAt} as revoked_at, ${rs.family} as family
          from ${rs} where ${rs.tokenId} = ${tokenId}`,
    )
    if (!row || row.revoked_at !== null) return null
    if (toStr(row.expires_at) <= nowIso()) return null
    if (!constantTimeEqual(sha256Hex(secret), toStr(row.secret_hash))) return null
    const userId = toStr(row.user_id)
    // A revoked/disabled account cannot refresh.
    const user = await this.getUserById(userId)
    if (!user || !user.enabled) return null
    return { userId, family: toStr(row.family) }
  }

  /**
   * Rotate ONE refresh session chain (integ-fix2 M2).
   * - live token + correct secret: mark the presented row consumed
   *   (revoked_at + rotated_to) and issue its successor in the SAME family.
   * - replay of an ALREADY-ROTATED token: the chain (family) is revoked
   *   entirely — that chain + descendants only, never the user's other
   *   concurrent login chains — and the caller must answer 401.
   * Other outcomes map to plain 401s with no revocation.
   */
  async rotateRefreshSession(
    tokenId: string,
    secret: string,
  ): Promise<
    | { kind: 'ok'; userId: string; session: { tokenId: string; secret: string } }
    | { kind: 'reused'; userId: string }
    | { kind: 'revoked' | 'expired' | 'unknown' | 'bad_secret' | 'disabled'; userId?: string }
  > {
    const rs = this.schema.refreshSessions
    const row = await this.db.get(
      sql`select ${rs.userId} as user_id, ${rs.secretHash} as secret_hash, ${rs.expiresAt} as expires_at,
                ${rs.revokedAt} as revoked_at, ${rs.rotatedTo} as rotated_to, ${rs.family} as family
          from ${rs} where ${rs.tokenId} = ${tokenId}`,
    )
    if (!row) return { kind: 'unknown' }
    const userId = toStr(row.user_id)
    if (row.revoked_at !== null) {
      if (row.rotated_to !== null) {
        // Replay of a token rotation already consumed -> kill this chain only.
        await this.revokeFamily(toStr(row.family))
        return { kind: 'reused', userId }
      }
      return { kind: 'revoked', userId }
    }
    if (toStr(row.expires_at) <= nowIso()) return { kind: 'expired', userId }
    if (!constantTimeEqual(sha256Hex(secret), toStr(row.secret_hash))) return { kind: 'bad_secret', userId }
    const user = await this.getUserById(userId)
    if (!user || !user.enabled) return { kind: 'disabled', userId }
    const family = toStr(row.family)
    const session = await this.createRefreshSession(userId, family)
    await this.db.run(
      sql`update ${rs} set ${bare(rs.revokedAt)} = ${nowIso()}, ${bare(rs.rotatedTo)} = ${session.tokenId}
          where ${rs.tokenId} = ${tokenId}`,
    )
    return { kind: 'ok', userId, session }
  }

  /** Revoke every live session of one login chain (family). */
  async revokeFamily(family: string): Promise<void> {
    const rs = this.schema.refreshSessions
    const at = nowIso()
    await this.db.run(
      sql`update ${rs} set ${bare(rs.revokedAt)} = ${at} where ${rs.family} = ${family} and ${rs.revokedAt} is null`,
    )
  }

  async revokeAllSessions(userId: string): Promise<void> {
    const rs = this.schema.refreshSessions
    const at = nowIso()
    await this.db.run(
      sql`update ${rs} set ${bare(rs.revokedAt)} = ${at} where ${rs.userId} = ${userId} and ${rs.revokedAt} is null`,
    )
  }

  async verifyApiToken(token: string): Promise<{ userId: string; role: 'admin' | 'user' } | null> {
    if (!token || !token.startsWith('mc_')) return null
    const cached = this.verifyCache.get(token)
    if (cached && cached.expiresAtMs > Date.now()) return { userId: cached.userId, role: cached.role }

    const t = this.schema.apiTokens
    const u = this.schema.users
    const prefix = token.slice(0, TOKEN_PREFIX_LEN)
    const rows = await this.db.all(
      sql`select ${t.id} as id, ${t.hash} as hash, ${t.userId} as user_id, ${t.scope} as scope,
                ${t.expiresAt} as expires_at, ${u.role} as user_role, ${u.enabled} as user_enabled
          from ${t} join ${u} on ${u.id} = ${t.userId}
          where ${t.prefix} = ${prefix} and ${t.revokedAt} is null`,
    )
    const now = nowIso()
    for (const row of rows) {
      const expiresAt = toStrOrNull(row.expires_at)
      if (expiresAt !== null && expiresAt <= now) continue
      if (!toBool(row.user_enabled)) continue
      let ok = false
      try {
        ok = await verify(toStr(row.hash), token)
      } catch (err) {
        this.logger?.warn('api token hash could not be verified', { id: toStr(row.id), error: String(err) })
        continue
      }
      if (!ok) continue
      // Scope is enforced, not decorative: a token only carries admin power when
      // BOTH its own scope is 'admin' AND its owner is currently an admin.
      // (A user's user-scope token never outranks its owner; an admin's
      // user-scope token stays least-privilege; promotion never upgrades an
      // existing user-scope token.)
      const role: 'admin' | 'user' =
        row.user_role === 'admin' && toStr(row.scope) === 'admin' ? 'admin' : 'user'
      const userId = toStr(row.user_id)
      await this.touchToken(toStr(row.id))
      this.rememberToken(token, userId, role, expiresAt)
      return { userId, role }
    }
    return null
  }

  // ---------------- extras (admin surfaces, CLI, bootstrap) ----------------

  async createUser(input: {
    email: string
    password: string
    name?: string | null
    role?: 'admin' | 'user'
  }): Promise<UserRecord> {
    const email = input.email.trim().toLowerCase()
    const existing = await this.getUserByEmail(email)
    if (existing) throw new Error(`user exists: ${email}`)
    const u = this.schema.users
    const id = newId('usr')
    const createdAt = nowIso()
    const passwordHash = await hashPassword(input.password)
    await this.db.run(
      sql`insert into ${u} (${bare(u.id)}, ${bare(u.email)}, ${bare(u.name)}, ${bare(u.role)}, ${bare(u.enabled)}, ${bare(u.passwordHash)}, ${bare(u.createdAt)})
          values (${id}, ${email}, ${input.name ?? null}, ${input.role ?? 'user'}, ${true}, ${passwordHash}, ${createdAt})`,
    )
    return { id, email, name: input.name ?? null, role: input.role ?? 'user', enabled: true, createdAt }
  }

  /**
   * Idempotent insert for built-in identities (the shared `anonymous` user). The password
   * hash is an unusable sentinel, so that account can never be logged into directly.
   */
  async ensureSystemUser(input: {
    id: string
    email: string
    name?: string | null
    role?: 'admin' | 'user'
  }): Promise<void> {
    const u = this.schema.users
    await this.db.run(
      sql`insert into ${u} (${bare(u.id)}, ${bare(u.email)}, ${bare(u.name)}, ${bare(u.role)}, ${bare(u.enabled)}, ${bare(u.passwordHash)}, ${bare(u.createdAt)})
          values (${input.id}, ${input.email.trim().toLowerCase()}, ${input.name ?? null}, ${input.role ?? 'user'},
                  ${true}, ${`!locked-${randomSecret(16)}`}, ${nowIso()})
          on conflict (${bare(u.id)}) do nothing`,
    )
  }

  async getUserById(id: string): Promise<UserRecord | null> {
    const u = this.schema.users
    const row = await this.db.get(this.userSelectSql().append(sql` where ${u.id} = ${id}`))
    return row ? rowToUser(row) : null
  }

  async hasAnyAdmin(): Promise<boolean> {
    const u = this.schema.users
    const row = await this.db.get(
      sql`select count(*) as n from ${u} where ${u.role} = ${'admin'} and ${u.enabled} = ${this.db.f.trueLit}`,
    )
    return Number(row?.n ?? 0) > 0
  }

  async listUsers(): Promise<UserRecord[]> {
    const u = this.schema.users
    const rows = await this.db.all(this.userSelectSql().append(sql` order by ${u.createdAt}, ${u.id}`))
    return rows.map(rowToUser)
  }

  async updateUser(
    id: string,
    patch: { email?: string; name?: string | null; role?: 'admin' | 'user'; enabled?: boolean; password?: string },
  ): Promise<UserRecord | null> {
    const u = this.schema.users
    const sets: ReturnType<typeof sql>[] = []
    if (patch.email !== undefined) sets.push(sql`${bare(u.email)} = ${patch.email.trim().toLowerCase()}`)
    if (patch.name !== undefined) sets.push(sql`${bare(u.name)} = ${patch.name}`)
    if (patch.role !== undefined) sets.push(sql`${bare(u.role)} = ${patch.role}`)
    if (patch.enabled !== undefined) sets.push(sql`${bare(u.enabled)} = ${patch.enabled}`)
    if (patch.password !== undefined) sets.push(sql`${bare(u.passwordHash)} = ${await hashPassword(patch.password)}`)
    if (sets.length > 0) {
      await this.db.run(sql`update ${u} set ${sql.join(sets, sql`, `)} where ${u.id} = ${id}`)
    }
    if (patch.password !== undefined || patch.enabled === false) {
      // Credential change or disable must kill live sessions (PROJECT_NOTES: REST API auth).
      await this.revokeAllSessions(id)
    }
    if (sets.length > 0) {
      // Deep-check #6: the 30 s verifyApiToken cache must not outlive a role or
      // enabled change (or any account edit) — drop it so the next request
      // re-reads the live row and picks up the new role/enabled state.
      this.verifyCache.clear()
    }
    return this.getUserById(id)
  }

  async createApiToken(
    userId: string,
    input: CreateApiTokenInput = {},
  ): Promise<{ token: string; record: ApiTokenRecord }> {
    const user = await this.getUserById(userId)
    if (!user) throw new Error(`unknown user: ${userId}`)
    const scope: 'user' | 'admin' = input.scope === 'admin' && user.role === 'admin' ? 'admin' : 'user'
    const body = randomSecret(32)
    const token = `mc_${body}`
    const prefix = token.slice(0, TOKEN_PREFIX_LEN)
    // @node-rs/argon2 v2 defaults to Argon2id; the cost profile below is the only override.
    const tokenHash = await hash(token, TOKEN_HASH_OPTS)
    const t = this.schema.apiTokens
    const id = newId('tok')
    const createdAt = nowIso()
    const expiresAt = input.expiresAt ?? null
    await this.db.run(
      sql`insert into ${t} (${bare(t.id)}, ${bare(t.userId)}, ${bare(t.label)}, ${bare(t.scope)}, ${bare(t.prefix)}, ${bare(t.hash)}, ${bare(t.createdAt)}, ${bare(t.expiresAt)})
          values (${id}, ${userId}, ${input.label ?? null}, ${scope}, ${prefix}, ${tokenHash}, ${createdAt}, ${expiresAt})`,
    )
    return {
      token,
      record: {
        id,
        userId,
        label: input.label ?? null,
        scope,
        prefix,
        createdAt,
        expiresAt,
        revokedAt: null,
        lastUsedAt: null,
      },
    }
  }

  async listApiTokens(userId: string): Promise<ApiTokenRecord[]> {
    const t = this.schema.apiTokens
    const rows = await this.db.all(
      sql`select ${t.id} as id, ${t.userId} as user_id, ${t.label} as label, ${t.scope} as scope,
                ${t.prefix} as prefix, ${t.createdAt} as created_at, ${t.expiresAt} as expires_at,
                ${t.revokedAt} as revoked_at, ${t.lastUsedAt} as last_used_at
          from ${t} where ${t.userId} = ${userId} order by ${t.createdAt}`,
    )
    return rows.map((row) => ({
      id: toStr(row.id),
      userId: toStr(row.user_id),
      label: toStrOrNull(row.label),
      scope: row.scope === 'admin' ? 'admin' : 'user',
      prefix: toStr(row.prefix),
      createdAt: toStr(row.created_at),
      expiresAt: toStrOrNull(row.expires_at),
      revokedAt: toStrOrNull(row.revoked_at),
      lastUsedAt: toStrOrNull(row.last_used_at),
    }))
  }

  async revokeApiToken(id: string): Promise<void> {
    const t = this.schema.apiTokens
    await this.db.run(sql`update ${t} set ${bare(t.revokedAt)} = ${nowIso()} where ${t.id} = ${id}`)
    this.verifyCache.clear()
  }

  // ---------------- internals ----------------

  private async touchToken(id: string): Promise<void> {
    const t = this.schema.apiTokens
    try {
      await this.db.run(sql`update ${t} set ${bare(t.lastUsedAt)} = ${nowIso()} where ${t.id} = ${id}`)
    } catch (err) {
      this.logger?.warn('could not record api token usage', { id, error: String(err) })
    }
  }

  private rememberToken(token: string, userId: string, role: 'admin' | 'user', expiresAt: string | null): void {
    if (this.verifyCache.size >= VERIFY_CACHE_MAX) {
      const oldest = this.verifyCache.keys().next()
      if (!oldest.done) this.verifyCache.delete(oldest.value)
    }
    const until = expiresAt ? Math.min(Date.now() + VERIFY_CACHE_TTL_MS, Date.parse(expiresAt)) : Date.now() + VERIFY_CACHE_TTL_MS
    this.verifyCache.set(token, { userId, role, expiresAtMs: until })
  }

  /** Hash a plaintext password with argon2id defaults. */
  async hashPassword(password: string): Promise<string> {
    return hashPassword(password)
  }

  private userSelectSql(): SQL {
    const u = this.schema.users
    return sql`select ${u.id} as id, ${u.email} as email, ${u.name} as name, ${u.role} as role,
                 ${u.enabled} as enabled, ${u.createdAt} as created_at from ${u}`
  }
}

export async function hashPassword(password: string): Promise<string> {
  return hash(password) // argon2id, library defaults
}

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password)
  } catch {
    return false
  }
}

function rowToUser(row: Record<string, unknown>): UserRecord {
  return {
    id: toStr(row.id),
    email: toStr(row.email),
    name: toStrOrNull(row.name),
    role: row.role === 'admin' ? 'admin' : 'user',
    enabled: toBool(row.enabled),
    createdAt: toStr(row.created_at),
  }
}

export function newUserId(): string {
  return newUuid()
}
