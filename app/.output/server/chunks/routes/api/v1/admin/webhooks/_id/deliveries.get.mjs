import { d as defineEventHandler, r as requireAdmin, g as getRouterParam, a as db, f as fail } from '../../../../../../_/nitro.mjs';
import 'node:crypto';
import 'unhead/server';
import '../../../../../../_/vue.mjs';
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

const deliveries_get = defineEventHandler((event) => {
  requireAdmin(event);
  const id = getRouterParam(event, "id");
  const d = db();
  if (!d.webhooks.some((w) => w.id === id)) fail("NOT_FOUND", "Webhook not found");
  return d.deliveries.filter((x) => x.webhookId === id).sort((a, b) => b.attemptedAt.localeCompare(a.attemptedAt)).slice(0, 100);
});

export { deliveries_get as default };
//# sourceMappingURL=deliveries.get.mjs.map
