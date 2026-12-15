import { d as defineEventHandler, r as requireAdmin, g as getRouterParam, a as db, f as fail, b as audit } from '../../../../../_/nitro.mjs';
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

const index_delete = defineEventHandler((event) => {
  const admin = requireAdmin(event);
  const id = getRouterParam(event, "id");
  const d = db();
  const webhook = d.webhooks.find((w) => w.id === id);
  if (!webhook) fail("NOT_FOUND", "Webhook not found");
  d.webhooks = d.webhooks.filter((w) => w.id !== id);
  d.deliveries = d.deliveries.filter((x) => x.webhookId !== id);
  audit(admin.email, "webhook.delete", webhook.url);
  return { ok: true };
});

export { index_delete as default };
//# sourceMappingURL=index.delete.mjs.map
