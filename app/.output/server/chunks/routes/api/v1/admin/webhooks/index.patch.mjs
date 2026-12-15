import { d as defineEventHandler, r as requireAdmin, g as getRouterParam, a as db, f as fail, p as parseBody, b as audit, W as WebhookUpdateRequest } from '../../../../../_/nitro.mjs';
import 'node:crypto';
import 'unhead/server';
import '../../../../../_/vue.mjs';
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

const index_patch = defineEventHandler(async (event) => {
  const admin = requireAdmin(event);
  const id = getRouterParam(event, "id");
  const d = db();
  const webhook = d.webhooks.find((w) => w.id === id);
  if (!webhook) fail("NOT_FOUND", "Webhook not found");
  const body = await parseBody(event, WebhookUpdateRequest);
  const t = body.boundTarget;
  if (t) {
    if (t.kind === "rule" && !d.rules.some((r) => r.id === t.ruleId)) fail("VALIDATION", `Unknown rule: ${t.ruleId}`);
    if (t.kind === "user" && !d.users.some((u) => u.id === t.userId)) fail("VALIDATION", `Unknown user: ${t.userId}`);
    if (t.kind === "group" && !d.groups.some((g) => g.id === t.groupId)) fail("VALIDATION", `Unknown group: ${t.groupId}`);
    webhook.boundTarget = t;
  }
  if (body.url !== void 0) webhook.url = body.url;
  if (body.secret !== void 0) webhook.secretSet = body.secret !== null;
  if (body.attempts !== void 0) webhook.attempts = body.attempts;
  if (body.enabled !== void 0) webhook.enabled = body.enabled;
  audit(admin.email, "webhook.update", `${webhook.url} enabled=${webhook.enabled}`);
  return webhook;
});

export { index_patch as default };
//# sourceMappingURL=index.patch.mjs.map
