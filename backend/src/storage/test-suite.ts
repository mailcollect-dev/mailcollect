// Shared end-to-end suite for the storage layer, run against BOTH engines
// (sqlite.store.test.ts and pg.store.test.ts). It exercises the frozen contract seams
// (MessageStore / UserStore / SearchProvider / FolderStore / FileStore) plus the extra
// methods the API and jobs layers use, so any dialect drift fails loudly.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ListQuery } from '@mailcollect/shared'
import type { StoredMessageMeta } from '../contracts.js'
import { ANONYMOUS_USER_ID, SEED_ALLOW_ALL_RULE_ID, SETTINGS_KEYS, type StorageHandles } from './index.js'
import { bootstrapStorage } from './bootstrap.js'
import { verifyPassword } from './user.store.js'
import type { SearchableMeta } from './search-text.js'

const ADMIN_EMAIL = 'root@example.com'
const ADMIN_PASSWORD = 'Str0ng-Admin-Passw0rd'

function meta(id: string, n: number, extra: Partial<SearchableMeta> = {}): SearchableMeta {
  const receivedAt = new Date(Date.parse('2026-01-01T00:00:00.000Z') + n * 60_000).toISOString()
  return {
    id,
    rawPath: `raw/00/${id}.eml`,
    receivedAt,
    from: 'Bob <bob@example.com>',
    to: ['alice@example.com'],
    cc: ['team@example.com'],
    bcc: [],
    subject: `Weekly report ${n}`,
    messageId: `<${id}@mailcollect.local>`,
    inReplyTo: null,
    references: [],
    size: 512 + n,
    snippet: 'the snippet text',
    attachments: [],
    bodyText: 'quarterly numbers inside the body',
    headers: [{ name: 'X-Priority', value: '1' }],
    ...extra,
  }
}

export function runStorageSuite(label: string, open: () => Promise<StorageHandles>): void {
  describe(`storage e2e (${label})`, () => {
    let s: StorageHandles
    let adminId = ''
    let aliceId = ''
    let carolId = ''

    beforeAll(async () => {
      s = await open()

      const boot = await bootstrapStorage(s, { adminEmail: ADMIN_EMAIL, adminPassword: ADMIN_PASSWORD })
      expect(boot.anonymousReady).toBe(true)
      expect(boot.seedRuleReady).toBe(true)
      expect(boot.adminCreated).toBe(ADMIN_EMAIL)
      // idempotent: no second admin, seed rule already present
      const again = await bootstrapStorage(s, { adminEmail: 'second@example.com', adminPassword: 'x'.repeat(16) })
      expect(again.adminCreated).toBeNull()

      const admin = await s.users.getUserByEmail(ADMIN_EMAIL)
      expect(admin).not.toBeNull()
      adminId = admin!.id
      aliceId = (await s.users.createUser({ email: 'Alice@Example.COM', password: 'correct-horse-battery', name: 'Alice' })).id
      carolId = (await s.users.createUser({ email: 'carol@example.com', password: 'stocking-stuffer', name: null })).id
      await s.folders.ensureSystemFolders(aliceId)
      await s.folders.ensureSystemFolders(ANONYMOUS_USER_ID)
    }, 120_000)

    afterAll(async () => {
      await s?.close()
    })

    // ---------------- health / migrations ----------------

    it('reports health and applied migrations', async () => {
      expect(await s.health()).toMatchObject({ ok: true, checks: { db: 'ok' } })
      const rules = await s.admin.listRules()
      expect(rules.map((r) => r.id)).toContain(SEED_ALLOW_ALL_RULE_ID)
      expect(await s.admin.hasSeedRuleEnabled()).toBe(true)
    })

    // ---------------- users ----------------

    it('creates users, lowercases email, verifies passwords', async () => {
      const row = await s.users.getUserByEmail('alice@example.com')
      expect(row?.email).toBe('alice@example.com')
      expect(await verifyPassword(row!.passwordHash, 'correct-horse-battery')).toBe(true)
      expect(await verifyPassword(row!.passwordHash, 'wrong password')).toBe(false)
      await expect(s.users.createUser({ email: 'alice@example.com', password: 'dupe-dupe-dupe' })).rejects.toThrow(/user exists/)
      expect(await s.users.hasAnyAdmin()).toBe(true)
    })

    it('anonymous account cannot be logged into', async () => {
      const anon = await s.users.getUserByEmail('anonymous@mailcollect.invalid')
      expect(anon?.id).toBe(ANONYMOUS_USER_ID)
      expect(await verifyPassword(anon!.passwordHash, '')).toBe(false)
    })

    it('api tokens verify, expire-proof against revoke, and never outrank their owner', async () => {
      const { token, record } = await s.users.createApiToken(aliceId, { label: 'cli' })
      expect(token.startsWith('mc_')).toBe(true)
      expect(await s.users.verifyApiToken(token)).toEqual({ userId: aliceId, role: 'user' })
      expect(await s.users.verifyApiToken('mc_definitely-not-a-token')).toBeNull()
      const listed = await s.users.listApiTokens(aliceId)
      expect(listed.find((t) => t.id === record.id)?.label).toBe('cli')
      expect(listed.find((t) => t.id === record.id)?.lastUsedAt).not.toBeNull()
      await s.users.revokeApiToken(record.id)
      expect(await s.users.verifyApiToken(token)).toBeNull()

      const adminToken = await s.users.createApiToken(adminId, { scope: 'admin' })
      expect((await s.users.verifyApiToken(adminToken.token))?.role).toBe('admin')
    })

    it('refresh sessions rotate, reject wrong secrets and die on revoke', async () => {
      const session = await s.users.createRefreshSession(aliceId)
      expect(await s.users.validateRefreshSession(session.tokenId, session.secret))
        .toEqual({ userId: aliceId, family: expect.any(String) })
      expect(await s.users.validateRefreshSession(session.tokenId, 'wrong-secret')).toBeNull()
      await s.users.revokeAllSessions(aliceId)
      expect(await s.users.validateRefreshSession(session.tokenId, session.secret)).toBeNull()
    })

    it('per-chain rotation (M2): replay kills only that chain, other logins survive', async () => {
      const chainA1 = await s.users.createRefreshSession(carolId)
      const chainB1 = await s.users.createRefreshSession(carolId)
      const famA1 = (await s.users.validateRefreshSession(chainA1.tokenId, chainA1.secret))!.family

      // rotate chain A: successor lives in the SAME family, predecessor is consumed
      const rotA = await s.users.rotateRefreshSession(chainA1.tokenId, chainA1.secret)
      expect(rotA.kind).toBe('ok')
      if (rotA.kind !== 'ok') return
      const famA = (await s.users.validateRefreshSession(rotA.session.tokenId, rotA.session.secret))!.family
      expect(famA).toBe(famA1)
      expect(await s.users.validateRefreshSession(chainA1.tokenId, chainA1.secret)).toBeNull()

      // replay of the already-rotated token -> chain A (incl. its successor) dies
      const replay = await s.users.rotateRefreshSession(chainA1.tokenId, chainA1.secret)
      expect(replay.kind).toBe('reused')
      expect(await s.users.validateRefreshSession(rotA.session.tokenId, rotA.session.secret)).toBeNull()

      // chain B is untouched: its rotation still works
      const rotB = await s.users.rotateRefreshSession(chainB1.tokenId, chainB1.secret)
      expect(rotB.kind).toBe('ok')
      if (rotB.kind !== 'ok') return
      expect((await s.users.validateRefreshSession(rotB.session.tokenId, rotB.session.secret))?.userId).toBe(carolId)

      // wrong secret on a live token never rotates
      const bad = await s.users.rotateRefreshSession(rotB.session.tokenId, 'nope')
      expect(bad.kind).toBe('bad_secret')
    })

    it('disabling a user kills their sessions', async () => {
      const session = await s.users.createRefreshSession(carolId)
      await s.users.updateUser(carolId, { enabled: false })
      expect(await s.users.validateRefreshSession(session.tokenId, session.secret)).toBeNull()
      await s.users.updateUser(carolId, { enabled: true })
      expect((await s.users.getUserById(carolId))?.enabled).toBe(true)
    })

    // ---------------- folders ----------------

    it('system folders are idempotent; user folders are case-insensitive', async () => {
      await s.folders.ensureSystemFolders(aliceId)
      const base = await s.folders.listFolders(aliceId)
      expect(base.map((f) => f.name).sort()).toEqual(['Archive', 'Inbox', 'Starred'])
      expect(base.every((f) => f.system)).toBe(true)

      const work = await s.folders.createFolder(aliceId, '  Work ')
      expect(work.system).toBe(false)
      expect((await s.folders.createFolder(aliceId, 'work')).id).toBe(work.id)
      expect((await s.folders.renameFolder(aliceId, work.id, 'Projects'))!.name).toBe('Projects')

      const inbox = await s.folders.findFolder(aliceId, 'Inbox')
      expect(await s.folders.renameFolder(aliceId, inbox!.id, ' nope ')).toMatchObject({ name: 'Inbox' })
      expect(await s.folders.deleteFolder(aliceId, inbox!.id)).toBe(false)
      expect(await s.folders.deleteFolder(aliceId, work.id)).toBe(true)
      expect(await s.folders.findFolder(aliceId, 'Projects')).toBeNull()
    })

    // ---------------- messages ----------------

    async function ingest(m: SearchableMeta): Promise<void> {
      await s.messages.insert(m as unknown as StoredMessageMeta)
      await s.search.index(m as unknown as StoredMessageMeta)
    }

    it('insert round-trips metadata, attachments and derived search text', async () => {
      const raw = Buffer.from(`From: bob@example.com\r\nSubject: Weekly report 1\r\n\r\nquarterly numbers inside the body\r\n`)
      const rawPath = await s.files.saveRaw('m-001', raw)
      const att = await s.files.saveAttachment('m-001', 'note.txt', Buffer.from('hello file'), 'text/plain')
      expect(await s.files.readRaw(rawPath)).toEqual(raw)
      expect(await s.files.read(att.path)).toEqual(Buffer.from('hello file'))

      await ingest(meta('m-001', 1, {
        rawPath,
        attachments: [{ id: att.id, path: att.path, filename: 'note.txt', mimeType: 'text/plain', size: att.size }],
      }))
      // second insert of the same id must not duplicate anything
      await s.messages.insert(meta('m-001', 1) as unknown as StoredMessageMeta)

      const detail = await s.messages.getDetail('m-001')
      expect(detail).toMatchObject({
        id: 'm-001',
        from: 'Bob <bob@example.com>',
        subject: 'Weekly report 1',
        messageId: '<m-001@mailcollect.local>',
        snippet: 'the snippet text',
        size: 513,
      })
      expect(detail!.to).toEqual(['alice@example.com'])
      expect(detail!.cc).toEqual(['team@example.com'])
      expect(detail!.attachments).toHaveLength(1)
      expect(detail!.attachments[0]).toMatchObject({ filename: 'note.txt', mimeType: 'text/plain', size: 10 })

      const parsed = await s.messages.getParsed('m-001')
      expect(parsed!.bodyText).toContain('quarterly numbers')
      expect(parsed!.headers['x-priority']).toBe('1')
      expect((await s.messages.stats()).count).toBe(1)
    })

    it('search finds by body/subject across both engines', async () => {
      expect((await s.search.search(ANONYMOUS_USER_ID, 'quarterly', 10)).includes('m-001')).toBe(true)
      expect((await s.search.search(ANONYMOUS_USER_ID, 'REPORT', 10)).includes('m-001')).toBe(true)
      expect(await s.search.search(ANONYMOUS_USER_ID, 'zzzz-nothing', 10)).toEqual([])
      expect(await s.search.search(ANONYMOUS_USER_ID, '   ', 10)).toEqual([])
    })

    it('visibility: seed rule covers anonymous, deny wins, admins always see', async () => {
      expect(await s.messages.visibleTo(ANONYMOUS_USER_ID, 'm-001')).toBe(true)
      // no allow rule targets carol -> admins only
      expect(await s.messages.visibleTo(carolId, 'm-001')).toBe(false)
      expect(await s.messages.visibleTo(adminId, 'm-001')).toBe(true)

      const allow = await s.admin.createRule({
        kind: 'allow',
        targets: [{ kind: 'user', userId: aliceId }],
        match: { logic: 'ALL', conditions: [{ field: { kind: 'from' }, op: 'contains', value: 'bob@' }] },
      })
      expect(await s.messages.visibleTo(aliceId, 'm-001')).toBe(true)

      const deny = await s.admin.createRule({
        kind: 'deny',
        targets: [{ kind: 'user', userId: aliceId }],
        match: { logic: 'ALL', conditions: [{ field: { kind: 'subject' }, op: 'starts_with', value: 'Weekly' }] },
      })
      expect(await s.messages.visibleTo(aliceId, 'm-001')).toBe(false)
      expect(await s.messages.visibleTo(adminId, 'm-001')).toBe(true) // deny rules do not bind admins

      expect(await s.admin.deleteRule(deny.id)).toBe(true)
      expect(await s.messages.visibleTo(aliceId, 'm-001')).toBe(true)
      expect((await s.admin.updateRule(allow.id, { enabled: false }))!.enabled).toBe(false)
      expect(await s.messages.visibleTo(aliceId, 'm-001')).toBe(false)
      await s.admin.updateRule(allow.id, { enabled: true })
    })

    it('visibility can target a group', async () => {
      const group = await s.admin.createGroup('Everyone', [aliceId, carolId])
      await s.admin.createRule({
        kind: 'allow',
        targets: [{ kind: 'group', groupId: group.id }],
        match: { logic: 'ANY', conditions: [{ field: { kind: 'from' }, op: 'contains', value: 'example.com' }] },
      })
      expect(await s.messages.visibleTo(carolId, 'm-001')).toBe(true)
      await s.admin.setGroupMembers(group.id, [aliceId])
      expect(await s.messages.visibleTo(carolId, 'm-001')).toBe(false)
      expect((await s.admin.listGroups())[0]!.memberIds).toEqual([aliceId])
    })

    it('header conditions read the stored header map', async () => {
      const rule = await s.admin.createRule({
        kind: 'deny',
        targets: [{ kind: 'anonymous' }],
        match: { logic: 'ALL', conditions: [{ field: { kind: 'header', name: 'X-Priority' }, op: 'equals', value: '1' }] },
      })
      expect(await s.messages.visibleTo(ANONYMOUS_USER_ID, 'm-001')).toBe(false)
      await s.admin.deleteRule(rule.id)
      expect(await s.messages.visibleTo(ANONYMOUS_USER_ID, 'm-001')).toBe(true)
    })

    it('list paginates, counts and filters without breaking visibility', async () => {
      for (let n = 2; n <= 8; n++) await ingest(meta(`m-00${n}`, n, { subject: n % 2 === 0 ? `Weekly report ${n}` : `Invoice ${n}` }))
      const q = (over: Partial<ListQuery> = {}): ListQuery => ({ limit: 3, ...over }) as ListQuery

      const page1 = await s.messages.list(aliceId, q())
      expect(page1.total).toBe(8)
      expect(page1.items).toHaveLength(3)
      expect(page1.items[0]!.id).toBe('m-008') // newest first
      expect(page1.nextCursor).not.toBeNull()

      const page3 = await s.messages.list(aliceId, q({ cursor: undefined, limit: 3 }))
      expect(page3.items.map((i) => i.id)).toEqual(page1.items.map((i) => i.id))

      const last = await s.messages.list(aliceId, q({ limit: 200 }))
      expect(last.items).toHaveLength(8)
      expect(last.nextCursor).toBeNull()

      // carol only sees what the group rule allows (it was narrowed to alice)
      expect((await s.messages.list(carolId, q({ limit: 200 }))).total).toBe(0)

      expect((await s.messages.list(aliceId, q({ subject: 'Invoice', limit: 200 }))).total).toBe(3)
      expect((await s.messages.list(aliceId, q({ from: 'BOB@', limit: 200 }))).total).toBe(8)
      // recipient filter runs over the JSON array column (json_each / jsonb_array_elements)
      expect((await s.messages.list(aliceId, q({ to: 'ALICE@ex', limit: 200 }))).total).toBe(8)
      expect((await s.messages.list(aliceId, q({ to: 'nobody@', limit: 200 }))).total).toBe(0)
      expect((await s.messages.list(aliceId, q({ query: 'quarterly', limit: 200 }))).total).toBe(8)
      expect((await s.messages.list(aliceId, q({ query: 'Invoice', limit: 200 }))).total).toBe(3)
      expect((await s.messages.list(aliceId, q({ after: '2026-01-01T00:05:00.000Z', limit: 200 }))).total).toBe(3)
      expect((await s.messages.list(aliceId, q({ before: '2026-01-01T00:02:00.000Z', limit: 200 }))).total).toBe(1)
    })

    it('per-user state: read, starred, folders, soft delete', async () => {
      const inbox = (await s.folders.findFolder(aliceId, 'Inbox'))!
      const archive = (await s.folders.findFolder(aliceId, 'Archive'))!

      await s.messages.setState(aliceId, 'm-001', { read: true, starred: true })
      expect(await s.messages.state(aliceId, 'm-001')).toMatchObject({ read: true, starred: true, deleted: false })
      expect(await s.messages.state(aliceId, 'm-999')).toBeNull()

      // folder ids that are not owned by the user are ignored, not trusted
      await s.messages.setState(aliceId, 'm-001', { folderIds: [inbox.id, 'fld_bogus', archive.id] })
      const st = await s.messages.state(aliceId, 'm-001')
      expect(st!.folderIds.sort()).toEqual([archive.id, inbox.id].sort())

      const q = (over: Partial<ListQuery> = {}): ListQuery => ({ limit: 200, ...over }) as ListQuery
      expect((await s.messages.list(aliceId, q({ read: 'read' }))).items.map((i) => i.id)).toEqual(['m-001'])
      expect((await s.messages.list(aliceId, q({ read: 'unread' }))).total).toBe(7)
      expect((await s.messages.list(aliceId, q({ starred: true }))).items.map((i) => i.id)).toEqual(['m-001'])
      expect((await s.messages.list(aliceId, q({ starred: false }))).total).toBe(7)
      // Inbox semantics (parity item 6): ingest grants every identity's system
      // Inbox, so the Inbox view is "everything I have not archived" — m-001 is
      // archived above and therefore leaves the view.
      expect((await s.messages.list(aliceId, q({ folder: 'Inbox' }))).items.map((i) => i.id))
        .toEqual(['m-008', 'm-007', 'm-006', 'm-005', 'm-004', 'm-003', 'm-002'])
      expect((await s.messages.list(aliceId, q({ folder: inbox.id }))).total).toBe(7)
      expect((await s.folders.folderCounts(aliceId))[inbox.id]).toBe(7)

      // explicit membership round-trip on top of ingest membership
      await s.messages.setFolder(aliceId, 'm-002', inbox.id, false)
      expect((await s.messages.list(aliceId, q({ folder: 'inbox' }))).total).toBe(6)
      await s.messages.setFolder(aliceId, 'm-002', inbox.id, true)
      expect((await s.messages.list(aliceId, q({ folder: 'Inbox' }))).total).toBe(7)

      await s.messages.softDelete(aliceId, 'm-008')
      expect((await s.messages.state(aliceId, 'm-008'))!.deleted).toBe(true)
      expect(await s.messages.visibleTo(aliceId, 'm-008')).toBe(false)
      expect((await s.messages.list(aliceId, q())).total).toBe(7)
      // anonymous still sees it: deletion is per-user
      expect(await s.messages.visibleTo(ANONYMOUS_USER_ID, 'm-008')).toBe(true)
    })

    it('search is visibility- and deletion-scoped', async () => {
      expect((await s.search.search(ANONYMOUS_USER_ID, 'quarterly', 20)).includes('m-008')).toBe(true)
      const forAlice = await s.search.search(aliceId, 'quarterly', 5)
      expect(forAlice.includes('m-008')).toBe(false)
      expect(forAlice.length).toBeGreaterThan(0)
      expect((await s.search.search(carolId, 'quarterly', 5)).length).toBe(0)
      expect((await s.search.search(aliceId, 'quarterly', 2)).length).toBe(2)
    })

    it('filter actions mark read, star and move', async () => {
      const archive = (await s.folders.findFolder(aliceId, 'Archive'))!
      await s.messages.applyFilterActions(aliceId, 'm-003', [
        { type: 'markRead' },
        { type: 'star' },
        { type: 'moveTo', folderIds: [archive.id] },
      ])
      const st = await s.messages.state(aliceId, 'm-003')
      expect(st).toMatchObject({ read: true, starred: true })
      expect(st!.folderIds).toContain(archive.id)
      await s.messages.applyFilterActions(aliceId, 'm-004', [{ type: 'delete' }])
      expect((await s.messages.state(aliceId, 'm-004'))!.deleted).toBe(true)
    })

    // ---------------- admin/config ----------------

    it('per-user filters round-trip', async () => {
      const first = await s.admin.createFilter({
        userId: aliceId,
        match: { logic: 'ALL', conditions: [{ field: { kind: 'subject' }, op: 'contains', value: 'invoice' }] },
        actions: [{ type: 'markRead' }],
      })
      const second = await s.admin.createFilter(
        { userId: aliceId, match: { logic: 'ALL', conditions: [{ field: { kind: 'from' }, op: 'equals', value: 'boss@example.com' }] }, actions: [{ type: 'star' }] },
      )
      expect(second.order).toBe(first.order + 1)
      expect((await s.admin.listFilters(aliceId)).map((f) => f.id)).toEqual([first.id, second.id])

      await s.admin.updateFilter(first.id, aliceId, { stop: true, actions: [{ type: 'star' }, { type: 'markRead' }] })
      expect((await s.admin.listFilters(aliceId))[0]).toMatchObject({ id: first.id, stop: true })

      // another user cannot touch alice's filter
      expect(await s.admin.deleteFilter(first.id, carolId)).toBe(false)
      expect(await s.admin.deleteFilter(first.id, aliceId)).toBe(true)
      expect(await s.admin.listFilters(aliceId)).toHaveLength(1)
    })

    it('settings, audit log, webhooks and deliveries persist', async () => {
      expect(await s.admin.getSetting(SETTINGS_KEYS.anonymousAllowAllSeed, false)).toBe(true)
      await s.admin.setSetting('smtp.lastSender', { host: '1.2.3.4', seen: 3 })
      expect(await s.admin.getSetting('smtp.lastSender', null)).toEqual({ host: '1.2.3.4', seen: 3 })
      expect(await s.admin.getSetting('missing.key', 'fallback')).toBe('fallback')

      await s.admin.logAudit({ actorUserId: adminId, action: 'rule.create', targetType: 'rule', targetId: 'r1', detail: { kind: 'allow' } })
      await s.admin.logAudit({ actorUserId: adminId, action: 'login', targetType: 'user', targetId: aliceId })
      const log = await s.admin.listAudit(5)
      expect(log[0]!.action).toBe('login')
      expect(log[1]!.detail).toEqual({ kind: 'allow' })

      const rule = (await s.admin.getRule(SEED_ALLOW_ALL_RULE_ID))!
      const hook = await s.admin.createWebhook({
        url: 'https://example.com/hook',
        secret: 'shared-secret',
        binding: { kind: 'rule', ruleId: rule.id },
        maxAttempts: 3,
      })
      expect(hook.binding).toEqual({ kind: 'rule', ruleId: rule.id })
      expect((await s.admin.listWebhooks())[0]!.id).toBe(hook.id)
      await s.admin.recordDelivery({ webhookId: hook.id, messageId: 'm-001', attempt: 1, statusCode: 500, status: 'failed', error: 'boom', durationMs: 12 })
      await s.admin.recordDelivery({ webhookId: hook.id, messageId: 'm-001', attempt: 2, statusCode: 200, status: 'ok', durationMs: 30 })
      const deliveries = await s.admin.listDeliveries(hook.id)
      expect(deliveries).toHaveLength(2)
      const byAttempt = (n: number) => deliveries.find((d) => d.attempt === n)!
      expect(byAttempt(2)).toMatchObject({ statusCode: 200, status: 'ok', error: null, messageId: 'm-001' })
      expect(byAttempt(1)).toMatchObject({ status: 'failed', error: 'boom', durationMs: 12 })
      expect((await s.admin.updateWebhook(hook.id, { enabled: false }))!.enabled).toBe(false)
      expect(await s.admin.deleteWebhook(hook.id)).toBe(true)
      await expect(
        s.admin.createWebhook({ url: 'https://x', binding: { kind: 'nonsense' } as never }),
      ).rejects.toThrow(/binding/)
    })

    it('the seed rule can be flipped off (first-login modal)', async () => {
      await s.admin.setSeedRuleEnabled(false)
      expect(await s.admin.hasSeedRuleEnabled()).toBe(false)
      expect(await s.messages.visibleTo(ANONYMOUS_USER_ID, 'm-001')).toBe(false)
      await s.admin.setSeedRuleEnabled(true)
      expect(await s.messages.visibleTo(ANONYMOUS_USER_ID, 'm-001')).toBe(true)
    })

    // ---------------- retention / files ----------------

    it('retention queries and hard delete release files', async () => {
      const all = await s.messages.idsOlderThan('2030-01-01T00:00:00.000Z', 50)
      expect(all.length).toBeGreaterThanOrEqual(8)
      const beyond = await s.messages.idsBeyondCount(3)
      expect(beyond.length).toBe(all.length - 3)
      expect(beyond).toContain('m-001') // oldest
      const overSize = await s.messages.idsBeyondSize(0)
      expect(overSize.length).toBe(all.length) // a zero-byte cap keeps nothing

      const detail = (await s.messages.getDetail('m-001'))!
      const purged = await s.messages.hardDeleteMessage('m-001')
      expect(purged.paths).toContain(detail.rawPath)
      expect(purged.paths.length).toBe(2) // raw + attachment
      expect(await s.messages.getDetail('m-001')).toBeNull()
      expect(await s.search.search(ANONYMOUS_USER_ID, 'quarterly', 20)).not.toContain('m-001')

      const removed = await s.files.release(purged.paths)
      expect([...removed].sort()).toEqual([...purged.paths].sort())
      const stats = await s.files.registryStats()
      // m-001's raw + attachment were the only payloads registered through the file store
      expect(stats.files).toBe(0)
      expect(stats.bytes).toBe(0)
    })

    it('file store is content-addressed and path-safe', async () => {
      const a = await s.files.saveRaw('dup-1', Buffer.from('same bytes'))
      const b = await s.files.saveRaw('dup-2', Buffer.from('same bytes'))
      expect(a).toBe(b)
      await expect(s.files.readRaw('../../etc/passwd')).rejects.toThrow(/escapes the data dir/)
      expect(s.files.exists('..\\..\\windows\\system32')).toBe(false) // path escape is rejected outright
      await expect(s.files.read('/definitely/not/here')).rejects.toThrow()
      const released = await s.files.release([a, a])
      expect(released).toEqual([a])
    })

    it('concurrent inserts survive a single-writer engine', async () => {
      const writes = Array.from({ length: 8 }, (_, i) => ingest(meta(`m-c${i}`, 100 + i)))
      await Promise.all(writes)
      const stats = await s.messages.stats()
      expect(stats.count).toBeGreaterThanOrEqual(15)
      expect(stats.newestAt! > stats.oldestAt!).toBe(true)
    })
  })
}
