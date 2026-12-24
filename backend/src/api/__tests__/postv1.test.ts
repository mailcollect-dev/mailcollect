// Post-v1 API tests: namespaces (CRUD, membership, routing, isolation of
// messages/search/rules/webhooks), personal webhooks, push subscription routes
// and the template-groups endpoint.
import { afterEach, describe, expect, it } from 'vitest'
import {
  NamespaceListResponse,
  PushCriteriaPatch,
  TemplateListResponse,
  WebhookView,
} from '@mailcollect/shared'
import type { StoredMessageMeta } from '../../contracts.js'
import {
  makeApi, makeUser, issueToken, call, body, expectEnvelope, seedMessage, type TestApi,
} from './helpers.js'

async function seedInNamespace(api: TestApi, nsId: string, def: { id: string; subject: string; body?: string; from?: string }) {
  const bodyText = def.body ?? 'body'
  const from = def.from ?? 'sender@acme.test'
  const raw = Buffer.from(
    [`From: ${from}`, 'To: catch@acme.test', `Subject: ${def.subject}`, 'Message-ID: <' + def.id + '@seed.test>', '', bodyText].join('\r\n'),
    'utf8',
  )
  const rawPath = await api.storage.files.saveRaw(def.id, raw)
  const meta: StoredMessageMeta = {
    id: def.id, rawPath, receivedAt: '2026-01-02T00:00:00Z', from, to: ['catch@acme.test'], cc: [], bcc: [],
    subject: def.subject, messageId: `<${def.id}@seed.test>`, inReplyTo: null, references: [],
    size: raw.byteLength, snippet: bodyText.slice(0, 80), attachments: [], bodyText, namespaceId: nsId,
  }
  await api.storage.messages.insert(meta)
  return meta
}

describe('post-v1 routes', () => {
  let api: TestApi | null = null
  afterEach(async () => {
    if (api) await api.close()
    api = null
  })

  it('namespaces: CRUD, membership, domain uniqueness and default protection', async () => {
    api = await makeApi()
    const adminTok = await issueToken(api, api.adminId, 'admin')
    const bob = await makeUser(api, 'bob@ns.test')
    const bobTok = await issueToken(api, bob.id)

    // anonymous + bob only see the default namespace initially
    const anonList = NamespaceListResponse.parse(body(await call(api.app, 'GET', '/api/v1/namespaces')))
    expect(anonList.items.map((n) => n.slug)).toEqual(['default'])
    const bobListBefore = NamespaceListResponse.parse(body(await call(api.app, 'GET', '/api/v1/namespaces', { token: bobTok })))
    expect(bobListBefore.items.map((n) => n.slug)).toEqual(['default'])

    // non-admin cannot create
    expectEnvelope(await call(api.app, 'POST', '/api/v1/admin/namespaces', { token: bobTok, body: { slug: 'x1', name: 'X' } }), 403, 'FORBIDDEN')

    // create
    const created = await call(api.app, 'POST', '/api/v1/admin/namespaces', {
      token: adminTok,
      body: { slug: 'acme', name: 'Acme', recipientDomains: ['acme.test'] },
    })
    expect(created.statusCode).toBe(201)
    const acme = body(created) as { id: string; slug: string; recipientDomains: string[] }
    expect(acme).toMatchObject({ slug: 'acme', recipientDomains: ['acme.test'] })

    // slug + domain conflicts
    expectEnvelope(await call(api.app, 'POST', '/api/v1/admin/namespaces', { token: adminTok, body: { slug: 'acme', name: 'Dup' } }), 409, 'CONFLICT')
    expectEnvelope(await call(api.app, 'POST', '/api/v1/admin/namespaces', { token: adminTok, body: { slug: 'other', name: 'Other', recipientDomains: ['acme.test'] } }), 409, 'CONFLICT')

    // domain routing helper
    expect(await api.storage.namespaces.resolveByRecipients(['Someone <x@ACME.test>'])).toBe(acme.id)
    expect(await api.storage.namespaces.resolveByRecipients(['x@elsewhere.test'])).toBe('default')

    // membership: bob cannot resolve acme until added
    expectEnvelope(await call(api.app, 'GET', '/api/v1/messages', { token: bobTok, headers: { 'x-mailcollect-namespace': 'acme' } }), 404, 'NOT_FOUND')
    const membersPut = await call(api.app, 'POST', `/api/v1/admin/namespaces/${acme.id}/members`, { token: adminTok, body: { userIds: [bob.id] } })
    expect(body(membersPut).userIds).toEqual([bob.id])
    const bobListAfter = NamespaceListResponse.parse(body(await call(api.app, 'GET', '/api/v1/namespaces', { token: bobTok })))
    expect(bobListAfter.items.map((n) => n.slug)).toEqual(['default', 'acme'])
    expect((await call(api.app, 'GET', `/api/v1/admin/namespaces/${acme.id}/members`, { token: adminTok })).statusCode).toBe(200)

    // update + default protections + delete rules
    const patched = await call(api.app, 'PATCH', `/api/v1/admin/namespaces/${acme.id}`, { token: adminTok, body: { name: 'Acme Corp' } })
    expect(body(patched).name).toBe('Acme Corp')
    expectEnvelope(await call(api.app, 'DELETE', '/api/v1/admin/namespaces/default', { token: adminTok }), 409, 'CONFLICT')
    await seedInNamespace(api, acme.id, { id: 'acme-1', subject: 'Hello acme' })
    expectEnvelope(await call(api.app, 'DELETE', `/api/v1/admin/namespaces/${acme.id}`, { token: adminTok }), 409, 'CONFLICT')
  })

  it('messages, search, rules and webhooks are isolated per namespace', async () => {
    api = await makeApi()
    const adminTok = await issueToken(api, api.adminId, 'admin')
    const bob = await makeUser(api, 'bob@ns.test')
    const bobTok = await issueToken(api, bob.id)
    const acme = body(await call(api.app, 'POST', '/api/v1/admin/namespaces', {
      token: adminTok, body: { slug: 'acme', name: 'Acme', recipientDomains: ['acme.test'] },
    })) as { id: string }
    await call(api.app, 'POST', `/api/v1/admin/namespaces/${acme.id}/members`, { token: adminTok, body: { userIds: [bob.id] } })
    // allow bob to see messages in acme (default seed rule targets anonymous only)
    const ruleRes0 = await call(api.app, 'POST', '/api/v1/admin/rules', {
      token: adminTok,
      headers: { 'x-mailcollect-namespace': 'acme' },
      body: { kind: 'allow', targets: [{ kind: 'user', userId: bob.id }], match: { logic: 'ALL', conditions: [{ field: { kind: 'subject' }, op: 'contains', value: 'needle' }] } },
    })
    expect(ruleRes0.statusCode).toBe(201)
    const ruleId = (body(ruleRes0) as { id: string }).id

    await seedMessage(api, { id: 'd1', from: 'a@default.test', subject: 'Default needle' })
    await seedInNamespace(api, acme.id, { id: 'a1', subject: 'Acme needle', body: 'acme body needle' })

    const acmeHeaders = { 'x-mailcollect-namespace': 'acme' }
    const defaultList = body(await call(api.app, 'GET', '/api/v1/messages?query=needle', { token: adminTok }))
    expect(defaultList.items.map((i: { id: string }) => i.id)).toEqual(['d1'])
    const acmeList = body(await call(api.app, 'GET', '/api/v1/messages?query=needle', { token: adminTok, headers: acmeHeaders }))
    expect(acmeList.items.map((i: { id: string }) => i.id)).toEqual(['a1'])

    // detail crossing namespaces -> 404
    expectEnvelope(await call(api.app, 'GET', '/api/v1/messages/a1', { token: adminTok }), 404, 'NOT_FOUND')
    expectEnvelope(await call(api.app, 'GET', '/api/v1/messages/d1', { token: adminTok, headers: acmeHeaders }), 404, 'NOT_FOUND')
    expect((await call(api.app, 'GET', '/api/v1/messages/a1', { token: bobTok, headers: acmeHeaders })).statusCode).toBe(200)

    // search is namespace scoped
    const searchAcme = body(await call(api.app, 'GET', '/api/v1/search?q=needle', { token: adminTok, headers: acmeHeaders }))
    expect(searchAcme.items.map((i: { id: string }) => i.id)).toEqual(['a1'])
    const searchDefault = body(await call(api.app, 'GET', '/api/v1/search?q=needle', { token: adminTok }))
    expect(searchDefault.items.map((i: { id: string }) => i.id)).toEqual(['d1'])

    // rules: created in acme live there; default header cannot patch/delete them
    const acmeRules = body(await call(api.app, 'GET', '/api/v1/admin/rules', { token: adminTok, headers: acmeHeaders }))
    expect(acmeRules.items.some((r: { id: string }) => r.id === ruleId)).toBe(true)
    const defaultRules = body(await call(api.app, 'GET', '/api/v1/admin/rules', { token: adminTok }))
    expect(defaultRules.items.some((r: { id: string }) => r.id === ruleId)).toBe(false)
    expectEnvelope(await call(api.app, 'PATCH', `/api/v1/admin/rules/${ruleId}`, { token: adminTok, body: { enabled: false } }), 404, 'NOT_FOUND')
    expectEnvelope(await call(api.app, 'DELETE', `/api/v1/admin/rules/${ruleId}`, { token: adminTok }), 404, 'NOT_FOUND')

    // admin webhooks are namespace scoped
    const wh = await call(api.app, 'POST', '/api/v1/admin/webhooks', {
      token: adminTok,
      headers: acmeHeaders,
      body: { url: 'https://hook.example.test/acme', boundTarget: { kind: 'anonymous' } },
    })
    expect(wh.statusCode).toBe(201)
    const whId = (body(wh) as { id: string }).id
    const acmeWh = body(await call(api.app, 'GET', '/api/v1/admin/webhooks', { token: adminTok, headers: acmeHeaders }))
    expect(acmeWh.items.map((w: { id: string }) => w.id)).toContain(whId)
    const defaultWh = body(await call(api.app, 'GET', '/api/v1/admin/webhooks', { token: adminTok }))
    expect(defaultWh.items.map((w: { id: string }) => w.id)).not.toContain(whId)
    expectEnvelope(await call(api.app, 'DELETE', `/api/v1/admin/webhooks/${whId}`, { token: adminTok }), 404, 'NOT_FOUND')
  })

  it('personal webhooks: CRUD + ownership isolation from admin webhooks', async () => {
    api = await makeApi()
    const adminTok = await issueToken(api, api.adminId, 'admin')
    const bob = await makeUser(api, 'bob@wh.test')
    const carol = await makeUser(api, 'carol@wh.test')
    const bobTok = await issueToken(api, bob.id)
    const carolTok = await issueToken(api, carol.id)

    // anonymous cannot use personal webhooks
    expectEnvelope(await call(api.app, 'GET', '/api/v1/webhooks'), 401, 'AUTH_REQUIRED')

    const created = await call(api.app, 'POST', '/api/v1/webhooks', {
      token: bobTok,
      body: { url: 'https://hook.example.test/bob', secret: 'bob-secret-123', boundTarget: { kind: 'user', userId: bob.id } },
    })
    expect(created.statusCode).toBe(201)
    const view = WebhookView.parse(body(created))
    expect(view.ownerUserId).toBe(bob.id)
    expect(view.hasSecret).toBe(true)

    // carol cannot see or touch bob's webhook
    expect(body(await call(api.app, 'GET', '/api/v1/webhooks', { token: carolTok })).items).toHaveLength(0)
    expectEnvelope(await call(api.app, 'PATCH', `/api/v1/webhooks/${view.id}`, { token: carolTok, body: { enabled: false } }), 404, 'NOT_FOUND')
    expectEnvelope(await call(api.app, 'GET', `/api/v1/webhooks/${view.id}/deliveries`, { token: carolTok }), 404, 'NOT_FOUND')

    // admin webhooks route does not manage personal webhooks
    expect(body(await call(api.app, 'GET', '/api/v1/admin/webhooks', { token: adminTok })).items).toHaveLength(0)
    expectEnvelope(await call(api.app, 'DELETE', `/api/v1/admin/webhooks/${view.id}`, { token: adminTok }), 404, 'NOT_FOUND')

    // bob can update + list deliveries; secret is never served
    const updated = body(await call(api.app, 'PATCH', `/api/v1/webhooks/${view.id}`, { token: bobTok, body: { enabled: false } })) as Record<string, unknown>
    expect(updated.enabled).toBe(false)
    expect(updated.secret).toBeUndefined()
    expect(body(await call(api.app, 'GET', `/api/v1/webhooks/${view.id}/deliveries`, { token: bobTok })).items).toEqual([])
    expect((await call(api.app, 'DELETE', `/api/v1/webhooks/${view.id}`, { token: bobTok })).statusCode).toBe(200)
    expect(body(await call(api.app, 'GET', '/api/v1/webhooks', { token: bobTok })).items).toHaveLength(0)
  })

  it('push routes: config, subscribe, criteria patch, unsubscribe', async () => {
    api = await makeApi()
    const bob = await makeUser(api, 'bob@push.test')
    const bobTok = await issueToken(api, bob.id)

    const cfg = body(await call(api.app, 'GET', '/api/v1/push/config'))
    expect(cfg.enabled).toBe(true)
    expect(typeof cfg.publicKey).toBe('string')
    expect(cfg.publicKey.length).toBeGreaterThan(20)

    const endpoint = 'https://push.example.test/sub/abc123'
    const sub = await call(api.app, 'POST', '/api/v1/push/subscribe', {
      token: bobTok,
      body: { endpoint, keys: { p256dh: 'BOrkH7examplep256dhkeyvalue1234567890abcdef', auth: 'auth-secret-123456' }, criteria: { mode: 'criteria', subjectContains: 'deploy' } },
    })
    expect(sub.statusCode).toBe(200)
    const rows = await api.storage.push.listForUser(bob.id)
    expect(rows).toHaveLength(1)
    expect(rows[0]!.criteria).toMatchObject({ mode: 'criteria', subjectContains: 'deploy' })

    // criteria without any needle is rejected by the shared schema
    expectEnvelope(await call(api.app, 'PATCH', '/api/v1/push/criteria', { token: bobTok, body: { criteria: { mode: 'criteria' } } }), 422, 'VALIDATION')
    const patched = await call(api.app, 'PATCH', '/api/v1/push/criteria', {
      token: bobTok, body: { criteria: { mode: 'all' } } satisfies PushCriteriaPatch,
    })
    expect(body(patched).updated).toBe(1)
    expect((await api.storage.push.listForUser(bob.id))[0]!.criteria).toEqual({ mode: 'all' })

    // anonymous cannot subscribe
    expectEnvelope(await call(api.app, 'POST', '/api/v1/push/subscribe', {
      body: { endpoint, keys: { p256dh: 'BOrkH7examplep256dhkeyvalue1234567890abcdef', auth: 'auth-secret-123456' } },
    }), 401, 'AUTH_REQUIRED')

    const del = await call(api.app, 'DELETE', '/api/v1/push/subscribe', { token: bobTok, body: { endpoint } })
    expect(body(del)).toMatchObject({ ok: true, removed: true })
    expect(await api.storage.push.listForUser(bob.id)).toHaveLength(0)
  })

  it('GET /templates groups messages with the same detected template (visible, namespace scoped)', async () => {
    api = await makeApi()
    const adminTok = await issueToken(api, api.adminId, 'admin')
    await seedMessage(api, { id: 't1', from: 'a@shop.test', subject: 'Order 1 shipped', body: 'Hi' })
    await seedMessage(api, { id: 't2', from: 'a@shop.test', subject: 'Order 2 shipped', body: 'Hi' })
    await seedMessage(api, { id: 't3', from: 'b@other.test', subject: 'Different', body: 'Hi' })

    // run the analysis pass (template detection lands in message_analysis/prep)
    for (const id of ['t1', 't2', 't3']) {
      await call(api.app, 'POST', `/api/v1/messages/${id}/analysis/rerun`, { token: adminTok })
    }
    const templates = TemplateListResponse.parse(body(await call(api.app, 'GET', '/api/v1/templates', { token: adminTok })))
    const group = templates.groups.find((g) => g.messageIds.includes('t1'))
    expect(group).toBeTruthy()
    expect(group!.messageIds.sort()).toEqual(['t1', 't2'])
    expect(group!.count).toBe(2)

    // analysis view exposes template info + sibling count
    const an = body(await call(api.app, 'GET', '/api/v1/messages/t1/analysis', { token: adminTok }))
    expect(an.template?.siblingCount).toBe(2)
    expect(an.template?.templateId).toBe(group!.templateId)
  })

  it('analysis template.siblingCount only counts siblings the viewer may see (VH-07)', async () => {
    api = await makeApi()
    const adminTok = await issueToken(api, api.adminId, 'admin')
    const bob = await makeUser(api, 'bob@tpl.test')
    const bobTok = await issueToken(api, bob.id)
    await call(api.app, 'POST', '/api/v1/admin/rules', {
      token: adminTok,
      body: { kind: 'allow', targets: [{ kind: 'user', userId: bob.id }], match: { logic: 'ALL', conditions: [{ field: { kind: 'subject' }, op: 'contains', value: 'VISIBLE' }] } },
    })
    await seedMessage(api, { id: 'tplv1', from: 's@shop.test', subject: 'VISIBLE one', body: 'a' })
    await seedMessage(api, { id: 'tplv2', from: 's@shop.test', subject: 'VISIBLE two', body: 'b' })
    await seedMessage(api, { id: 'tplv3', from: 's@shop.test', subject: 'HIDDEN three', body: 'c' })
    for (const id of ['tplv1', 'tplv2', 'tplv3']) {
      await api.storage.messages.setTemplate(id, { templateId: 'tpl_shared_pt', label: 'shop template', senderDomain: 'shop.test' })
    }
    const bobView = body(await call(api.app, 'GET', '/api/v1/messages/tplv1/analysis', { token: bobTok }))
    expect(bobView.template.siblingCount).toBe(2)
    const adminView = body(await call(api.app, 'GET', '/api/v1/messages/tplv1/analysis', { token: adminTok }))
    expect(adminView.template.siblingCount).toBe(3)
    const bobGroups = body(await call(api.app, 'GET', '/api/v1/templates', { token: bobTok }))
    const group = (bobGroups.groups as Array<{ templateId: string; messageIds: string[]; count: number }>).find(g => g.templateId === 'tpl_shared_pt')
    expect(group?.messageIds.sort()).toEqual(['tplv1', 'tplv2'])
    expect(group?.count).toBe(2)
  })

  it('push subscribe: https-only endpoints, per-user cap, cross-user endpoint conflict (VH-04)', async () => {
    api = await makeApi()
    const bob = await makeUser(api, 'bob2@push.test')
    const carol = await makeUser(api, 'carol2@push.test')
    const bobTok = await issueToken(api, bob.id)
    const carolTok = await issueToken(api, carol.id)
    const keys = { p256dh: 'BOrkH7examplep256dhkeyvalue1234567890abcdef', auth: 'auth-secret-123456' }
    expectEnvelope(await call(api.app, 'POST', '/api/v1/push/subscribe', { token: bobTok, body: { endpoint: 'http://push.example.test/x', keys } }), 422, 'VALIDATION')
    const first = 'https://push.example.test/u0'
    expect((await call(api.app, 'POST', '/api/v1/push/subscribe', { token: bobTok, body: { endpoint: first, keys } })).statusCode).toBe(200)
    for (let i = 1; i < 10; i++) {
      expect((await call(api.app, 'POST', '/api/v1/push/subscribe', { token: bobTok, body: { endpoint: `https://push.example.test/u${i}`, keys } })).statusCode).toBe(200)
    }
    expectEnvelope(await call(api.app, 'POST', '/api/v1/push/subscribe', { token: bobTok, body: { endpoint: 'https://push.example.test/u10', keys } }), 409, 'CONFLICT')
    expectEnvelope(await call(api.app, 'POST', '/api/v1/push/subscribe', { token: carolTok, body: { endpoint: first, keys } }), 409, 'CONFLICT')
  })
})
