// POP3 server suite: real listener over node:net against a bootstrapped
// SQLite storage (same pattern as the smtp auth tests). Fixtures are inserted
// straight through FileStore+MessageStore so RETR byte-expectations match the
// stored raw exactly (unicode subject, CRLF body, dot-leading body line).
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openStorage, type StorageHandles } from '../../storage/index.js'
import { newId } from '../../storage/ids.js'
import type { StoredMessageMeta } from '../../contracts.js'
import { Pop3Listener, readPop3Settings } from '../index.js'
import { dotStuff } from '../wire.js'
import { Pop3TestClient } from './helpers/pop3-client.js'

const quietLogger = {
  info: () => {},
  warn: () => {},
  error: () => {},
}

const ADMIN_EMAIL = 'popper@example.com' // admin role -> sees every message
const ADMIN_PASSWORD = '***'
const LIMITED_EMAIL = 'limited@example.com' // role user, no rules -> empty view
const OFF_EMAIL = 'off@example.com'

let dir = ''
let storage: StorageHandles
let pop3: Pop3Listener
let port = 0
let adminId = ''

interface Fixture {
  id: string
  raw: Buffer
  subject: string
  receivedAt: string
}

const fixtures: Fixture[] = []

function buildFixtures(): void {
  const fix1 = Buffer.from(
    [
      'From: alice@example.com',
      'To: popper@example.com',
      'Subject: plain one',
      'Message-ID: <fix1@mailcollect.test>',
      '',
      'first line',
      'second line',
      '',
    ].join('\r\n'),
    'utf8',
  )
  const fix2 = Buffer.from(
    [
      'From: unicode@example.com',
      'To: popper@example.com',
      'Subject: Ünïcödé — Sübjéct ✓',
      'Message-ID: <fix2@mailcollect.test>',
      '',
      'line A',
      'line B',
      '',
      'after blank ✓',
      '',
    ].join('\r\n'),
    'utf8',
  )
  // 7 body lines, the 3rd starts with '.' in the STORED raw -> RETR/TOP must
  // emit it dot-stuffed (RFC 1939 §3) or framing corrupts the stream.
  const fix3 = Buffer.from(
    [
      'From: dots@example.com',
      'To: popper@example.com',
      'Subject: dot framing',
      '',
      'body 1',
      'body 2',
      '.leading dot line',
      'body 4',
      'body 5',
      'body 6',
      'body 7',
      '',
    ].join('\r\n'),
    'utf8',
  )
  const raws = [fix1, fix2, fix3]
  const subjects = ['plain one', 'Ünïcödé — Sübjéct ✓', 'dot framing']
  raws.forEach((raw, i) => {
    fixtures.push({
      id: newId('msg'),
      raw,
      subject: subjects[i] ?? '',
      receivedAt: `2026-01-01T10:0${i}:00.000Z`, // ASC: fixture order == POP3 numbering
    })
  })
}

async function seedFixtures(): Promise<void> {
  for (const f of fixtures) {
    const rawPath = await storage.files.saveRaw(f.id, f.raw)
    const meta: StoredMessageMeta = {
      id: f.id,
      rawPath,
      receivedAt: f.receivedAt,
      from: 'seed@example.com',
      to: ['popper@example.com'],
      cc: [],
      bcc: [],
      subject: f.subject,
      messageId: `<seed-${f.id}@mailcollect.test>`,
      inReplyTo: null,
      references: [],
      size: f.raw.length,
      snippet: f.subject,
      attachments: [],
      bodyText: f.raw.toString('utf8'),
    }
    await storage.messages.insert(meta)
  }
}

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'mc-pop3-'))
  buildFixtures()
  storage = await openStorage(
    { dbUrl: 'sqlite:mailcollect.db', dataDir: dir },
    { logger: quietLogger, bootstrap: true, adminEmail: ADMIN_EMAIL, adminPassword: ADMIN_PASSWORD },
  )
  await storage.users.createUser({ email: LIMITED_EMAIL, password: '***' })
  const off = await storage.users.createUser({ email: OFF_EMAIL, password: '***' })
  await storage.users.updateUser(off.id, { enabled: false })
  await seedFixtures()
  const admin = await storage.users.getUserByEmail(ADMIN_EMAIL)
  adminId = admin?.id ?? ''
  pop3 = new Pop3Listener({ host: '127.0.0.1', port: 0, storage, logger: quietLogger })
  port = (await pop3.start()).port
}, 60_000)

afterAll(async () => {
  await pop3.stop()
  await storage.close()
  rmSync(dir, { recursive: true, force: true })
}, 30_000)

// F1 (critic-pop3): +OK/LIST/STAT/UIDL/RSET octets are the POST-dot-stuffing
// sizes — exactly what RETR emits — so the expected numbers here go through
// dotStuff too (identical to raw.length for fixtures without dot-leading
// lines; fix3 gains +1 octet for its stuffed body line).
const sizes = (): number[] => fixtures.map((f) => dotStuff(f.raw).length)
const total = (): number => fixtures.reduce((acc, f) => acc + dotStuff(f.raw).length, 0)

async function adminSession(): Promise<Pop3TestClient> {
  const c = await Pop3TestClient.connect(port)
  await c.login(ADMIN_EMAIL, ADMIN_PASSWORD)
  return c
}

describe('pop3 greeting + capabilities', () => {
  it('greets, answers CAPA unauthenticated with USER/UIDL/TOP/PIPELINING', async () => {
    const c = await Pop3TestClient.connect(port)
    const capa = await c.cmdMulti('CAPA')
    expect(capa.ok).toBe(true)
    expect(capa.lines).toEqual(['USER', 'UIDL', 'TOP', 'PIPELINING'])
    // APOP/STLS are explicitly refused, not silently ignored
    expect((await c.cmd('APOP x y')).firstLine).toContain('APOP not supported')
    expect((await c.cmd('STLS')).firstLine).toContain('STLS not supported')
    c.quit()
  })
})

describe('pop3 authentication', () => {
  it('refuses transaction commands before auth but answers NOOP/QUIT', async () => {
    const c = await Pop3TestClient.connect(port)
    for (const cmd of ['STAT', 'LIST', 'UIDL', 'RETR 1', 'TOP 1 1', 'DELE 1', 'RSET']) {
      const r = await c.cmd(cmd)
      expect(r.ok, cmd).toBe(false)
    }
    expect((await c.cmd('NOOP')).ok).toBe(true)
    const q = await c.cmd('QUIT')
    expect(q.ok).toBe(true)
    await c.waitForClose()
  })

  it('PASS without USER is refused; bad/unknown/disabled logins refused, session stays usable', async () => {
    const c = await Pop3TestClient.connect(port)
    expect((await c.cmd('PASS whatever')).ok).toBe(false)
    await c.cmd(`USER ${ADMIN_EMAIL}`)
    expect((await c.cmd('PASS wrong-password')).ok).toBe(false)
    await c.cmd(`USER nobody@example.com`)
    expect((await c.cmd('PASS whatever')).ok).toBe(false)
    await c.cmd(`USER ${OFF_EMAIL}`)
    expect((await c.cmd('PASS ***')).ok).toBe(false)
    expect((await c.cmd('NOOP')).ok).toBe(true) // session survived failed auth
    const login = await c.login(ADMIN_EMAIL, ADMIN_PASSWORD)
    expect(login.firstLine).toBe(`+OK maildrop has 3 messages (${total()} octets)`)
    // USER/PASS in transaction state are refused
    expect((await c.cmd(`USER ${ADMIN_EMAIL}`)).ok).toBe(false)
    c.quit()
  })

  it('email lookup is case-insensitive', async () => {
    const c = await Pop3TestClient.connect(port)
    await c.login('POPPer@Example.com', ADMIN_PASSWORD)
    expect((await c.cmd('NOOP')).ok).toBe(true)
    c.quit()
  })

  it('A1: >10 failed logins per IP make further -ERR slow; no lockout, no crash', async () => {
    // Dedicated listener: its throttle counter starts clean, independent of the
    // failed logins other tests fire at the shared one.
    const guarded = new Pop3Listener({ host: '127.0.0.1', port: 0, storage, logger: quietLogger })
    const guardedPort = (await guarded.start()).port
    try {
      const c = await Pop3TestClient.connect(guardedPort)
      for (let i = 0; i < 10; i++) {
        await c.cmd(`USER ${ADMIN_EMAIL}`)
        expect((await c.cmd(`PASS wrong-${String(i)}`)).ok).toBe(false)
      }
      // 11th failure in the window: throttled (+250ms budget) but still a
      // plain -ERR on the same session.
      await c.cmd(`USER ${ADMIN_EMAIL}`)
      const t11 = Date.now()
      const r11 = await c.cmd('PASS wrong-11', 10_000)
      const dt11 = Date.now() - t11
      expect(r11.ok).toBe(false)
      expect(r11.firstLine).toContain('login authentication failed')
      expect(dt11, '11th failure inside the window must be slowed').toBeGreaterThanOrEqual(180)

      // the delay grows with the next failure (+500ms budget)
      await c.cmd(`USER ${ADMIN_EMAIL}`)
      const t12 = Date.now()
      expect((await c.cmd('PASS wrong-12', 10_000)).ok).toBe(false)
      expect(Date.now() - t12, '12th failure must be slowed further').toBeGreaterThanOrEqual(430)

      // slows only failures: a valid login still succeeds and works
      await c.login(ADMIN_EMAIL, ADMIN_PASSWORD)
      expect((await c.cmd('STAT')).ok).toBe(true)
      c.quit()

      // server is healthy for new connections too
      const d = await Pop3TestClient.connect(guardedPort)
      expect((await d.cmd('NOOP')).ok).toBe(true)
      d.quit()
    } finally {
      await guarded.stop()
    }
  })
})

describe('pop3 shared anonymous credential (POP3_ANONYMOUS_PASSWORD)', () => {
  it('USER anonymous + shared password opens the anonymous mailbox; wrong password is refused', async () => {
    process.env.POP3_ANONYMOUS_PASSWORD = 'shared-anon-pass'
    try {
      const c = await Pop3TestClient.connect(port)
      await c.cmd('USER anonymous')
      expect((await c.cmd('PASS wrong')).ok).toBe(false)
      const login = await c.login('anonymous@mailcollect.invalid', 'shared-anon-pass')
      expect(login.firstLine).toContain('+OK maildrop has')
      expect((await c.cmd('STAT')).ok).toBe(true)
      c.quit()
    } finally {
      delete process.env.POP3_ANONYMOUS_PASSWORD
    }
  })

  it('is disabled when POP3_ANONYMOUS_PASSWORD is unset', async () => {
    delete process.env.POP3_ANONYMOUS_PASSWORD
    const c = await Pop3TestClient.connect(port)
    await c.cmd('USER anonymous')
    expect((await c.cmd('PASS anything')).ok).toBe(false)
    c.quit()
  })
})

describe('pop3 empty mailbox (visibility-scoped view)', () => {
  it('STAT/LIST/UIDL are empty for a user with no visibility', async () => {
    const c = await Pop3TestClient.connect(port)
    await c.login(LIMITED_EMAIL, '***')
    expect((await c.cmd('STAT')).firstLine).toBe('+OK 0 0')
    const list = await c.cmdMulti('LIST')
    expect(list.firstLine).toBe('+OK 0 0')
    expect(list.lines).toEqual([])
    const uidl = await c.cmdMulti('UIDL')
    expect(uidl.firstLine).toBe('+OK 0')
    expect(uidl.lines).toEqual([])
    expect((await c.cmd('RETR 1')).ok).toBe(false)
    c.quit()
  })
})

describe('pop3 STAT / LIST / UIDL match the seeded fixture set', () => {
  it('STAT counts all three fixtures', async () => {
    const c = await adminSession()
    expect((await c.cmd('STAT')).firstLine).toBe(`+OK 3 ${total()}`)
    c.quit()
  })

  it('LIST all + single match ids/sizes in arrival order', async () => {
    const c = await adminSession()
    const list = await c.cmdMulti('LIST')
    expect(list.firstLine).toBe(`+OK 3 ${total()}`)
    expect(list.lines).toEqual(fixtures.map((f, i) => `${i + 1} ${sizes()[i]}`))
    expect((await c.cmd('LIST 2')).firstLine).toBe(`+OK 2 ${sizes()[1]}`)
    expect((await c.cmd('LIST 999')).ok).toBe(false)
    expect((await c.cmd('LIST abc')).ok).toBe(false)
    c.quit()
  })

  it('UIDL all + single use the message id as stable uidl', async () => {
    const c = await adminSession()
    const uidl = await c.cmdMulti('UIDL')
    expect(uidl.firstLine).toBe('+OK 3')
    expect(uidl.lines).toEqual(fixtures.map((f, i) => `${i + 1} ${f.id}`))
    expect((await c.cmd('UIDL 2')).firstLine).toBe(`+OK 2 ${fixtures[1]!.id}`)
    expect((await c.cmd('UIDL 999')).ok).toBe(false)
    c.quit()
  })
})

describe('pop3 RETR', () => {
  it('RETR returns byte-exact raw (unicode subject + CRLF body)', async () => {
    const c = await adminSession()
    // FIX3 has a leading-dot body line -> RFC-stuffed, covered by the next test
    for (let i = 1; i <= 2; i++) {
      const retr = await c.cmdMulti(`RETR ${i}`)
      expect(retr.ok, `RETR ${i}`).toBe(true)
      expect(retr.firstLine).toBe(`+OK ${sizes()[i - 1]} octets`)
      expect(retr.payload.equals(fixtures[i - 1]!.raw), `RETR ${i} bytes`).toBe(true)
    }
    c.quit()
  })

  it('RETR dot-stuffs a leading-dot body line; unstuffed output matches raw', async () => {
    const c = await adminSession()
    const retr = await c.cmdMulti('RETR 3')
    expect(retr.ok).toBe(true)
    const text = retr.payload.toString('latin1') // latin1: byte-preserving
    expect(text).toContain('\r\n..leading dot line\r\n')
    const unstuffed = text
      .split('\r\n')
      .map((l) => (l.startsWith('..') ? l.slice(1) : l))
      .join('\r\n')
    expect(unstuffed).toBe(fixtures[2]!.raw.toString('latin1'))
    // stream framing survived: the session is still usable
    expect((await c.cmd('STAT')).firstLine).toBe(`+OK 3 ${total()}`)
    c.quit()
  })

  it('RETR on bad numbers is refused', async () => {
    const c = await adminSession()
    expect((await c.cmd('RETR')).ok).toBe(false)
    expect((await c.cmd('RETR 0')).ok).toBe(false)
    expect((await c.cmd('RETR 99')).ok).toBe(false)
    expect((await c.cmd('RETR x')).ok).toBe(false)
    c.quit()
  })

  it('F1: +OK/LIST/STAT announce the post-stuffing bytes the client actually reads', async () => {
    const c = await adminSession()
    const retr = await c.cmdMulti('RETR 3') // the dot-leading-line fixture
    const announced = Number(/(\d+) octets/.exec(retr.firstLine)?.[1])
    const stuffed = dotStuff(fixtures[2]!.raw)
    expect(announced, '+OK must announce the post-stuffing size').toBe(stuffed.length)
    expect(announced, 'announced octets must equal the bytes read before the terminating dot').toBe(retr.payload.length)
    expect(announced, 'exactly one extra octet for the one dot-leading line').toBe(fixtures[2]!.raw.length + 1)

    // LIST rows and the STAT total use the same post-stuffing sizes
    const list = await c.cmdMulti('LIST')
    const perMsg = list.lines.map((l) => Number(l.split(' ')[1]))
    const listTotal = Number(/\+OK \d+ (\d+)/.exec(list.firstLine)?.[1])
    expect(perMsg).toEqual(sizes())
    expect(perMsg.reduce((a, b) => a + b, 0)).toBe(listTotal)
    expect((await c.cmd('STAT')).firstLine).toBe(`+OK ${perMsg.length} ${listTotal}`)
    c.quit()
  })
})

describe('pop3 TOP framing', () => {
  it('TOP n 0 returns headers plus blank separator only', async () => {
    const c = await adminSession()
    const top = await c.cmdMulti('TOP 1 0')
    expect(top.ok).toBe(true)
    expect(top.lines).toEqual([
      'From: alice@example.com',
      'To: popper@example.com',
      'Subject: plain one',
      'Message-ID: <fix1@mailcollect.test>',
      '',
    ])
    c.quit()
  })

  it('TOP 3 5 returns headers + first 5 body lines; TOP 3 100 clamps to the body', async () => {
    const c = await adminSession()
    const headers = [
      'From: dots@example.com',
      'To: popper@example.com',
      'Subject: dot framing',
      '',
    ]
    const top5 = await c.cmdMulti('TOP 3 5')
    expect(top5.lines).toEqual([...headers, 'body 1', 'body 2', '..leading dot line', 'body 4', 'body 5'])
    const topAll = await c.cmdMulti('TOP 3 100')
    expect(topAll.lines.slice(4)).toEqual([
      'body 1',
      'body 2',
      '..leading dot line',
      'body 4',
      'body 5',
      'body 6',
      'body 7',
    ])
    // terminating dot consumed correctly on both: next command parses
    expect((await c.cmd('STAT')).firstLine).toBe(`+OK 3 ${total()}`)
    c.quit()
  })

  it('TOP syntax and range errors are refused', async () => {
    const c = await adminSession()
    expect((await c.cmd('TOP 1')).ok).toBe(false)
    expect((await c.cmd('TOP 1 -1')).ok).toBe(false)
    expect((await c.cmd('TOP 1 x')).ok).toBe(false)
    expect((await c.cmd('TOP 999 1')).ok).toBe(false)
    expect((await c.cmd('NOOP')).ok).toBe(true)
    c.quit()
  })
})

describe('pop3 DELE / RSET / QUIT (POP3-view-only deletions)', () => {
  it('DELE hides within the session, RSET restores, QUIT persists for later POP3 sessions', async () => {
    const victim = fixtures[1]!

    const a = await adminSession()
    expect((await a.cmd('DELE 2')).firstLine).toBe('+OK message 2 deleted')
    expect((await a.cmd('DELE 2')).firstLine).toContain('already deleted')
    expect((await a.cmd('DELE 999')).ok).toBe(false)
    expect((await a.cmd('DELE abc')).ok).toBe(false)
    expect((await a.cmd('RETR 2')).ok).toBe(false)
    expect((await a.cmd('STAT')).firstLine).toBe(`+OK 2 ${total() - victim.raw.length}`)
    const hiddenList = await a.cmdMulti('LIST')
    expect(hiddenList.lines).toEqual([`1 ${sizes()[0]}`, `3 ${sizes()[2]}`])
    const hiddenUidl = await a.cmdMulti('UIDL')
    expect(hiddenUidl.lines).toEqual([`1 ${fixtures[0]!.id}`, `3 ${fixtures[2]!.id}`])
    // RSET unmarks
    const rset = await a.cmd('RSET')
    expect(rset.firstLine).toBe(`+OK maildrop has 3 messages (${total()} octets)`)
    const retr2 = await a.cmdMulti('RETR 2') // full payload must be consumed
    expect(retr2.ok).toBe(true)
    expect(retr2.payload.equals(victim.raw)).toBe(true)
    // mark again; this time QUIT commits it
    const dele2 = await a.cmd('DELE 2')
    expect(dele2.firstLine).toBe('+OK message 2 deleted')
    expect((await a.cmd('QUIT')).ok).toBe(true)
    await a.waitForClose()

    // new session: POP3 view excludes the message. Per RFC 1939 the numbering
    // is per-session (UIDL stays the stable identity across sessions), so the
    // remaining messages are renumbered 1..2 and UIDL still carries the ids.
    const b = await adminSession()
    const listB = await b.cmdMulti('LIST')
    expect(listB.lines).toEqual([`1 ${sizes()[0]}`, `2 ${sizes()[2]}`])
    const uidlB = await b.cmdMulti('UIDL')
    expect(uidlB.lines).toEqual([`1 ${fixtures[0]!.id}`, `2 ${fixtures[2]!.id}`])
    const retrB = await b.cmdMulti('RETR 2')
    expect(retrB.firstLine).toBe(`+OK ${sizes()[2]} octets`)
    expect(retrB.payload.equals(fixtures[2]!.raw)).toBe(false) // dot-stuffed FIX3
    expect((await b.cmd('STAT')).firstLine).toBe(`+OK 2 ${total() - victim.raw.length}`)
    b.quit()

    // server-side state untouched: the REST /messages path (MessageStore.list,
    // the exact call behind the route) still shows the message, and the
    // user's per-message soft-delete flag is still false.
    const rest = await storage.messages.list(adminId, { limit: 200 })
    expect(rest.items.map((i) => i.id)).toContain(victim.id)
    const st = await storage.messages.state(adminId, victim.id)
    expect(st?.deleted ?? false).toBe(false)
  })
})

describe('pop3 resilience', () => {
  it('garbage lines get -ERR and never crash the server or the session', async () => {
    const c = await Pop3TestClient.connect(port)
    for (const junk of ['ZZZZZ', 'LIST foo', 'TOP 1 x', 'RETR', 'LIST 99999', '  ', ' binary']) {
      expect((await c.cmd(junk)).ok, junk).toBe(false)
    }
    // session still usable afterwards
    await c.login(ADMIN_EMAIL, ADMIN_PASSWORD)
    expect((await c.cmd('NOOP')).ok).toBe(true)
    c.quit()
  })

  it('an over-long command line is refused and the connection dropped', async () => {
    const c = await Pop3TestClient.connect(port)
    c.write(`NOOP ${'A'.repeat(4000)}`) // > RFC 1939's 512-byte command limit
    const r = await c.readAny()
    expect(r.firstLine).toContain('-ERR')
    await c.waitForClose(5_000)
  })

  it('50 rapid connect/disconnect cycles leave a healthy server', async () => {
    for (let i = 0; i < 50; i++) {
      const c = await Pop3TestClient.connect(port)
      c.destroy() // hang up right after the greeting, no QUIT
    }
    // plus 5 concurrent authenticated sessions
    await Promise.all(
      Array.from({ length: 5 }, async () => {
        const c = await adminSession()
        expect((await c.cmd('NOOP')).ok).toBe(true)
        c.quit()
      }),
    )
    const c = await adminSession()
    expect((await c.cmd('STAT')).ok).toBe(true)
    c.quit()
  })

  it('idle connections are dropped after the configured timeout', async () => {
    const idle = new Pop3Listener({
      host: '127.0.0.1',
      port: 0,
      timeoutMin: 0.05, // 3s instead of the default 10min
      storage,
      logger: quietLogger,
    })
    const idlePort = (await idle.start()).port
    try {
      const c = await Pop3TestClient.connect(idlePort)
      const t0 = Date.now()
      await c.waitForClose(6_000) // server closes it at ~3s
      expect(Date.now() - t0).toBeGreaterThanOrEqual(2_000)
    } finally {
      await idle.stop()
    }
  })
})

describe('pop3 env config', () => {
  it('defaults: port 1100, 127.0.0.1, 10min, 64 conns; POP3_PORT=0 disables', () => {
    expect(readPop3Settings({})).toEqual({ host: '127.0.0.1', port: 1100, timeoutMin: 10, maxConnections: 64 })
    expect(readPop3Settings({ POP3_PORT: '0' })).toBeNull()
    expect(readPop3Settings({ POP3_PORT: 'nope' })).toBeNull()
    expect(readPop3Settings({ POP3_PORT: '995', POP3_HOST: '0.0.0.0', POP3_TIMEOUT_MIN: '0.5', POP3_MAX_CONNECTIONS: '8' })).toEqual({
      host: '0.0.0.0',
      port: 995,
      timeoutMin: 0.5,
      maxConnections: 8,
    })
  })
})
