// STARTTLS (RFC 3207) + LOGINDISABLED suite: real listener with a self-signed
// test certificate, plaintext socket upgraded mid-session via node:tls.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openStorage, type StorageHandles } from '../../storage/index.js'
import { createEventBus, type InProcessEventBus } from '../../core/eventbus.js'
import { ImapListener } from '../index.js'
import { ImapTestClient, quote, type CommandResponse } from './helpers/imap-client.js'
import { TEST_CERT_PEM, TEST_KEY_PEM } from './helpers/test-cert.js'

const quietLogger = {
  info: (..._args: unknown[]) => {},
  warn: (..._args: unknown[]) => {},
  error: (...args: unknown[]) => {
    if (process.env.IMAP_TEST_DEBUG) console.error('[imap error]', ...args)
  },
}

const ADMIN_EMAIL = 'tls-admin@example.com'
const ADMIN_PASSWORD = '***'

let dir = ''
let storage: StorageHandles
let bus: InProcessEventBus
let certPath = ''
let keyPath = ''
let imap: ImapListener
let port = 0

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'mc-imap-tls-'))
  storage = await openStorage(
    { dbUrl: 'sqlite:mailcollect.db', dataDir: dir },
    { logger: quietLogger, bootstrap: true, adminEmail: ADMIN_EMAIL, adminPassword: ADMIN_PASSWORD },
  )
  certPath = path.join(dir, 'cert.pem')
  keyPath = path.join(dir, 'key.pem')
  writeFileSync(certPath, TEST_CERT_PEM)
  writeFileSync(keyPath, TEST_KEY_PEM)
  bus = createEventBus(quietLogger)
  imap = new ImapListener({
    host: '127.0.0.1',
    port: 0,
    tlsCert: certPath,
    tlsKey: keyPath,
    storage,
    bus,
    logger: quietLogger,
  })
  port = (await imap.start()).port
}, 60_000)

afterAll(async () => {
  await imap.stop()
  await storage.close()
  rmSync(dir, { recursive: true, force: true })
}, 30_000)

function lineMatching(r: CommandResponse, re: RegExp): string {
  const line = r.lines.find((l) => re.test(l))
  if (line === undefined) throw new Error(`no line matching ${re}\n---\n${r.lines.join('\n')}`)
  return line
}

describe('STARTTLS', () => {
  it('advertises STARTTLS + LOGINDISABLED pre-TLS and refuses auth until upgraded', async () => {
    const c = await ImapTestClient.connect(port)
    expect(c.greeting).toContain('STARTTLS')
    expect(c.greeting).toContain('LOGINDISABLED')
    const caps = await c.cmd('A1', 'CAPABILITY')
    const capLine = lineMatching(caps, /^\* CAPABILITY /)
    expect(capLine).toContain('STARTTLS')
    expect(capLine).toContain('LOGINDISABLED')
    expect(capLine).toContain('AUTH=PLAIN')

    const login = await c.cmd('A2', `LOGIN ${quote(ADMIN_EMAIL)} ${quote(ADMIN_PASSWORD)}`)
    expect(login.status).toBe('NO')
    expect(login.tagged).toContain('PRIVACYREQUIRED')
    const b64 = Buffer.from(`\u0000${ADMIN_EMAIL}\u0000${ADMIN_PASSWORD}`, 'utf8').toString('base64')
    const auth = await c.cmd('A3', `AUTHENTICATE PLAIN ${b64}`)
    expect(auth.status).toBe('NO')
    expect(auth.tagged).toContain('PRIVACYREQUIRED')

    const st = await c.cmd('A4', 'STARTTLS')
    expect(st.status, st.tagged).toBe('OK')
    expect(st.tagged).toContain('Begin TLS negotiation now')
    await c.upgradeTls()

    const caps2 = await c.cmd('B1', 'CAPABILITY')
    const capLine2 = lineMatching(caps2, /^\* CAPABILITY /)
    expect(capLine2).toContain('AUTH=PLAIN')
    expect(capLine2).toContain('SORT')
    expect(capLine2).toContain('THREAD=REFERENCES')
    expect(capLine2).not.toContain('STARTTLS')
    expect(capLine2).not.toContain('LOGINDISABLED')

    const ok = await c.cmd('B2', `LOGIN ${quote(ADMIN_EMAIL)} ${quote(ADMIN_PASSWORD)}`)
    expect(ok.status, ok.tagged).toBe('OK')
    expect((await c.cmd('B3', 'SELECT INBOX')).status).toBe('OK')
    expect((await c.cmd('B4', 'STATUS INBOX (MESSAGES)')).status).toBe('OK')
    expect((await c.cmd('B5', 'LOGOUT')).status).toBe('OK')
  })

  it('rejects STARTTLS when already secure or authenticated', async () => {
    const c = await ImapTestClient.connect(port)
    expect((await c.cmd('A1', 'STARTTLS')).status).toBe('OK')
    await c.upgradeTls()
    // secure, not yet authenticated
    const again = await c.cmd('A2', 'STARTTLS')
    expect(again.status).toBe('BAD')
    expect(again.tagged).toContain('already using TLS')
    // authenticated over TLS
    await c.login(ADMIN_EMAIL, ADMIN_PASSWORD, 'A3')
    const afterAuth = await c.cmd('A4', 'STARTTLS')
    expect(afterAuth.status).toBe('BAD')
    expect(afterAuth.tagged).toContain('before authentication')
    c.close()
  })

  it('NO [CANNOT] when no certificate is configured', async () => {
    const plain = new ImapListener({ host: '127.0.0.1', port: 0, storage, bus, logger: quietLogger })
    const plainPort = (await plain.start()).port
    try {
      const c = await ImapTestClient.connect(plainPort)
      expect(c.greeting).not.toContain('STARTTLS')
      expect(c.greeting).not.toContain('LOGINDISABLED')
      const r = await c.cmd('A1', 'STARTTLS')
      expect(r.status).toBe('NO')
      expect(r.tagged).toContain('CANNOT')
      // plaintext login stays available on a listener without certs
      expect((await c.cmd('A2', `LOGIN ${quote(ADMIN_EMAIL)} ${quote(ADMIN_PASSWORD)}`)).status).toBe('OK')
      c.close()
    } finally {
      await plain.stop()
    }
  })

  it('starttls:false keeps plaintext auth open and does not advertise STARTTLS', async () => {
    const noSt = new ImapListener({
      host: '127.0.0.1',
      port: 0,
      tlsCert: certPath,
      tlsKey: keyPath,
      starttls: false,
      storage,
      bus,
      logger: quietLogger,
    })
    const noStPort = (await noSt.start()).port
    try {
      const c = await ImapTestClient.connect(noStPort)
      expect(c.greeting).not.toContain('STARTTLS')
      expect(c.greeting).not.toContain('LOGINDISABLED')
      expect((await c.cmd('A0', 'STARTTLS')).status).toBe('NO')
      expect((await c.cmd('A1', `LOGIN ${quote(ADMIN_EMAIL)} ${quote(ADMIN_PASSWORD)}`)).status).toBe('OK')
      // authenticated state rejects STARTTLS as a state error
      expect((await c.cmd('A2', 'STARTTLS')).status).toBe('BAD')
      c.close()
    } finally {
      await noSt.stop()
    }
  })
})