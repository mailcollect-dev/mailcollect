// Analysis endpoints + attachments.zip: view contract, admin link-check
// toggle reflected in capabilities, rerun, zip stream, and 404s.
import { afterEach, describe, expect, it } from 'vitest'
import { AdminSettingsView, MessageAnalysisView } from '@mailcollect/shared'
import { makeApi, issueToken, call, body, expectEnvelope, seedMessage, type TestApi } from './helpers.js'

describe('analysis + attachments.zip routes', () => {
  let api: TestApi | null = null
  afterEach(async () => {
    if (api) await api.close()
    api = null
  })

  it('GET analysis returns contract-pure view with capabilities from env', async () => {
    api = await makeApi()
    const tok = await issueToken(api, api.adminId, 'admin')
    await seedMessage(api, { id: 'm1', from: 'a@x.test', subject: 'Hi', body: 'hello' })
    const res = await call(api.app, 'GET', '/api/v1/messages/m1/analysis', { token: tok })
    expect(res.statusCode).toBe(200)
    const view = MessageAnalysisView.parse(res.json())
    expect(view.linkCheckEnabled).toBe(true)
    expect(view.capabilities).toEqual({ linkCheck: true, spam: false, screenshots: false })
    expect(view.links).toBeNull()
    expect(view.compat).toBeNull()
    expectEnvelope(await call(api.app, 'GET', '/api/v1/messages/missing/analysis', { token: tok }), 404, 'NOT_FOUND')
  })

  it('admin settings expose + persist linkCheckEnabled (toggle reflected in analysis)', async () => {
    api = await makeApi()
    const tok = await issueToken(api, api.adminId, 'admin')
    await seedMessage(api, { id: 'm1', from: 'a@x.test', subject: 'Hi', body: 'hello' })
    const before = await call(api.app, 'GET', '/api/v1/admin/settings', { token: tok })
    expect(AdminSettingsView.parse(before.json()).linkCheckEnabled).toBe(true)
    const patched = await call(api.app, 'PATCH', '/api/v1/admin/settings', { token: tok, body: { linkCheckEnabled: false } })
    expect(patched.statusCode).toBe(200)
    expect(AdminSettingsView.parse(patched.json()).linkCheckEnabled).toBe(false)
    const view = MessageAnalysisView.parse(body(await call(api.app, 'GET', '/api/v1/messages/m1/analysis', { token: tok })))
    expect(view.linkCheckEnabled).toBe(false)
    expect(view.capabilities.linkCheck).toBe(false)
  })

  it('POST analysis/rerun computes compat locally (no sidecars configured)', async () => {
    api = await makeApi()
    const tok = await issueToken(api, api.adminId, 'admin')
    await seedMessage(api, { id: 'm1', from: 'a@x.test', subject: 'Hi', body: 'hello' })
    const res = await call(api.app, 'POST', '/api/v1/messages/m1/analysis/rerun', { token: tok })
    expect(res.statusCode).toBe(200)
    const view = MessageAnalysisView.parse(res.json())
    expect(view.compat).not.toBeNull()
    expect(view.compat?.score).toBeGreaterThanOrEqual(0)
  })

  it('GET attachments.zip streams a store-only ZIP with every attachment', async () => {
    api = await makeApi()
    const tok = await issueToken(api, api.adminId, 'admin')
    await seedMessage(api, {
      id: 'm2',
      from: 'ci@x.test',
      subject: 'Logs',
      body: 'attached',
      attachments: [
        { filename: 'log.txt', mimeType: 'text/plain', data: Buffer.from('line1\nline2\n') },
        { filename: 'log.txt', mimeType: 'text/plain', data: Buffer.from('second with same name') },
      ],
    })
    const res = await call(api.app, 'GET', '/api/v1/messages/m2/attachments.zip', { token: tok })
    expect(res.statusCode).toBe(200)
    expect(String(res.headers['content-type'])).toContain('application/zip')
    expect(String(res.headers['content-disposition'])).toContain('m2-attachments.zip')
    const buf = (res as unknown as { rawPayload: Buffer }).rawPayload
    expect(buf.subarray(0, 4)).toEqual(Buffer.from('PK\x03\x04'))
    const text = buf.toString('latin1')
    expect(text).toContain('log.txt')
    expect(text).toContain('log-1.txt')
    // message without attachments -> 404
    await seedMessage(api, { id: 'm3', from: 'x@x.test', subject: 'none', body: 'no att' })
    expectEnvelope(await call(api.app, 'GET', '/api/v1/messages/m3/attachments.zip', { token: tok }), 404, 'NOT_FOUND')
  })
})
