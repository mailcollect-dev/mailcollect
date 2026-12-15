import { d as defineEventHandler, r as requireAdmin, p as parseBody, a as db, f as fail, n as nextId, b as audit, i as WebhookCreateRequest } from '../../../../_/nitro.mjs';
import 'node:crypto';
import 'unhead/server';
import '../../../../_/vue.mjs';
import 'unhead/legacy';
import 'unhead/plugins';
import 'zod';
import 'node:http';
import 'node:https';
import 'node:events';
import 'node:buffer';
import 'node:fs';
import 'node:url';
import '@iconify/utils';
import 'consola';
import 'node:path';

const index_post = defineEventHandler(async (event) => {
  const admin = requireAdmin(event);
  const body = await parseBody(event, WebhookCreateRequest);
  const d = db();
  const t = body.boundTarget;
  if (t.kind === "rule" && !d.rules.some((r) => r.id === t.ruleId)) fail("VALIDATION", `Unknown rule: ${t.ruleId}`);
  if (t.kind === "user" && !d.users.some((u) => u.id === t.userId)) fail("VALIDATION", `Unknown user: ${t.userId}`);
  if (t.kind === "group" && !d.groups.some((g) => g.id === t.groupId)) fail("VALIDATION", `Unknown group: ${t.groupId}`);
  const webhook = {
    id: nextId("wh"),
    url: body.url,
    secretSet: !!body.secret,
    boundTarget: body.boundTarget,
    attempts: body.attempts,
    enabled: body.enabled,
    createdAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  d.webhooks.push(webhook);
  audit(admin.email, "webhook.create", webhook.url);
  return webhook;
});

export { index_post as default };
//# sourceMappingURL=index4.post.mjs.map
