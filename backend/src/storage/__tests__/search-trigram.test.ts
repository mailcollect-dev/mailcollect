// perf wave: SQLite trigram substring index (migration 0004) + the list()?query=
// prefilter. The prefilter must be a strict superset of the plain instr scan: these
// tests pin (a) migration/apply wiring, (b) result equality vs an oracle scan, and
// (c) index sync through re-index and hard delete.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import { bootstrapStorage, openStorage, type StorageHandles } from '../index.js'
import { appliedMigrations } from '../migrate.js'
import { ANONYMOUS_USER_ID } from '../constants.js'
import type { StoredMessageMeta } from '../../contracts.js'

let dir = ''
let storage: StorageHandles | undefined

async function open(): Promise<StorageHandles> {
  dir = mkdtempSync(path.join(tmpdir(), 'mc-trig-test-'))
  const s = await openStorage({ dbUrl: 'sqlite:trig.db', dataDir: dir })
  // anonymous identity + seed allow-all rule: list(ANONYMOUS...) sees everything
  await bootstrapStorage(s, {})
  return s
}

afterAll(async () => {
  await storage?.close()
  if (dir) rmSync(dir, { recursive: true, force: true })
})

function must(): StorageHandles {
  if (!storage) throw new Error('storage handle is closed')
  return storage
}

function metaOf(id: string, over: Partial<StoredMessageMeta> = {}): StoredMessageMeta {
  return {
    id,
    rawPath: 'raw/' + id + '.eml',
    receivedAt: '2026-01-01T00:00:00Z',
    from: 'sender.zero@external.test',
    to: ['recipient.one@bench.test', 'cc.two@bench.test'],
    cc: [],
    bcc: [],
    subject: 'Quarterly report 2026',
    messageId: '<' + id + '@t.local>',
    inReplyTo: null,
    references: [],
    size: 128,
    snippet: 'snip',
    attachments: [],
    bodyText: 'invoice2026total summary for Q4',
    headers: { From: 'sender.zero@external.test' },
    ...over,
  }
}

/**
 * Oracle: the exact predicate list() would run WITHOUT the trigram prefilter
 * (instr substring over subject/from/to-elements/body, anonymous visibility seed
 * rule = allow all, soft-deletes excluded). Bounded, unordered compare.
 */
async function oracleIds(term: string): Promise<string[]> {
  const rows = await must().db.all(
    sql`select m.id as id
        from messages m
        left join message_state st on st.user_id = ${ANONYMOUS_USER_ID} and st.message_id = m.id
        left join message_search s on s.message_id = m.id
        where coalesce(${sql.raw('st.deleted')}, 0) = 0
          and (instr(lower(m.subject), lower(${term})) > 0
               or instr(lower(m.from_addr), lower(${term})) > 0
               or exists (select 1 from json_each(m.to_json) el where instr(lower(el.value), lower(${term})) > 0)
               or instr(lower(coalesce(s.body, '')), lower(${term})) > 0)`,
  )
  return rows.map((r) => String(r.id)).sort()
}

async function listIds(term: string): Promise<string[]> {
  const res = await must().messages.list(ANONYMOUS_USER_ID, { limit: 200, query: term })
  return res.items.map((i) => i.id).sort()
}

describe('migration 0004 (sqlite trigram)', () => {
  it('applies 0004, creates messages_trig and the raw columns, backfilled on old rows', async () => {
    storage = await open()
    expect(await appliedMigrations(must().db)).toContain('0004_search_trigram.sql')
    const trig = await must().db.get(
      sql`select name from sqlite_master where type = 'table' and name = 'messages_trig'`,
    )
    expect(trig).toBeDefined()
    const cols = await must().db.all(sql`select name from pragma_table_info('message_search')`)
    const names = cols.map((c) => String(c.name))
    expect(names).toContain('sender_raw')
    expect(names).toContain('recipients_raw')

  })

  it('upsertSearchRow writes raw mirrors and the trigram index syncs', async () => {
    await must().messages.insert(metaOf('msg_raw'))
    const after = await must().db.get(
      sql`select sender_raw, recipients_raw from message_search where message_id = ${'msg_raw'}`,
    )
    expect(String(after?.sender_raw)).toBe('sender.zero@external.test')
    expect(String(after?.recipients_raw)).toBe('recipient.one@bench.test cc.two@bench.test')

    // mid-word substring (pure FTS tokenization would miss these)
    expect(await listIds('oice202')).toEqual(['msg_raw'])
    // case-insensitive
    expect(await listIds('INVOICE')).toEqual(['msg_raw'])
    // punctuation substring of the sender (lossy normalized columns must NOT gate this)
    expect(await listIds('.zero@')).toEqual(['msg_raw'])

    // re-index with new text: trigger updates the trigram index, old text disappears
    await must().search.index(metaOf('msg_raw', { bodyText: 'brandnew body content' }))
    expect(await listIds('oice202')).toEqual([])
    expect(await listIds('randnew')).toEqual(['msg_raw'])
    expect(await listIds('oice202')).toEqual(await oracleIds('oice202'))
  })

  it('list()?query= results equal the no-prefilter oracle across tricky terms', async () => {
    await must().messages.insert(metaOf('msg_a', { from: 'billing@stripe.com', subject: 'Stripe \"invoice\" #42' }))
    await must().messages.insert(metaOf('msg_b', { bodyText: 'ünïcode wörks and sp aces too', to: ['q  sp aces z'] }))
    await must().messages.insert(metaOf('msg_c', { subject: 'zzzuniquezzz' }))

    for (const term of [
      'zzzuniquezzz', // exact
      'unique',       // mid-word, >=3
      'nique',        // mid-word
      'zz',           // < 3 -> fallback scan path
      'z',            // < 3
      '@stripe',      // punctuation-bearing
      'Stripe "',    // embedded quote (FTS phrase escape)
      'voice" #4',    // quote + space, >= 3
      ' sp aces ',    // spaces inside phrase
      'ünïc',         // non-ascii
      'nomatch-xyz',  // empty both sides
      'r Q4',         // trailing-boundary phrase, >= 3
    ]) {
      expect(await listIds(term), 'term=' + term).toEqual(await oracleIds(term))
    }
  })

  it('hard delete removes the row from list() and the prefilter never resurrects it', async () => {
    const before = await listIds('zzzuniquezzz')
    expect(before).toContain('msg_c')
    await must().messages.hardDeleteMessage('msg_c')
    expect(await listIds('zzzuniquezzz')).not.toContain('msg_c')
    expect(await listIds('zzzuniquezzz')).toEqual(await oracleIds('zzzuniquezzz'))
  })

  it('upgrade from 0003: pre-existing rows are backfilled and stay findable', async () => {
    // Stand up a DB holding ONLY migrations 0001..0003 (old message_search shape), with
    // one stored message, then open it through openStorage so 0004 runs its backfill.
    const { DatabaseSync } = await import('node:sqlite')
    const { readFileSync, mkdtempSync: mk, rmSync } = await import('node:fs')
    const legacyDir = mk(path.join(tmpdir(), 'mc-trig-legacy-'))
    const dbPath = path.join(legacyDir, 'mailcollect.db')
    const raw = new DatabaseSync(dbPath)
    raw.exec('create table if not exists _mc_migrations (id text primary key, applied_at text not null)')
    const dir1 = path.resolve('src/storage/migrations/sqlite')
    for (const f of ['0001_init.sql', '0002_search_fts.sql', '0003_refresh_families.sql']) {
      raw.exec(readFileSync(path.join(dir1, f), 'utf8'))
      raw.exec("insert into _mc_migrations (id, applied_at) values ('" + f + "', '2026-01-01T00:00:00Z')")
    }
    raw.exec("insert into messages (id, received_at, created_at, from_addr, subject, raw_path, to_json) values ('msg_legacy', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', 'sender.zero@external.test', 'Legacy row', 'raw/x.eml', '[\"recipient\", \"one bench test\"]')")
    raw.exec("insert into message_search (message_id, subject, sender, recipients, body) values ('msg_legacy', 'Legacy row', 'sender zero external test', 'recipient one bench test', 'legacy body text here')")
    raw.close()
    if (storage) await storage.close()
    storage = await openStorage({ dbUrl: 'sqlite://' + legacyDir.replaceAll('\\', '/') + '/mailcollect.db', dataDir: legacyDir })
    await bootstrapStorage(storage, {})
    expect(await appliedMigrations(must().db)).toContain('0004_search_trigram.sql')
    const row = await must().db.get(sql`select sender_raw, recipients_raw from message_search where message_id = ${'msg_legacy'}`)
    expect(String(row?.sender_raw)).toBe('sender.zero@external.test')
    expect(String(row?.recipients_raw)).toBe('recipient one bench test')
    // '@external' survives only in raw text (normalized sender folded it away) —
    // the trigram backfill keeps the prefilter a true superset after upgrades.
    expect(await listIds('@external')).toEqual(['msg_legacy'])
    expect(await listIds('@external')).toEqual(await oracleIds('@external'))
    await storage.close()
    storage = undefined
    rmSync(legacyDir, { recursive: true, force: true })
  })
})
