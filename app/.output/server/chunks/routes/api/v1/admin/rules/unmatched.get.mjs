import { d as defineEventHandler, r as requireAdmin, a as db, m as matchGroup } from '../../../../../_/nitro.mjs';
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

const unmatched_get = defineEventHandler((event) => {
  requireAdmin(event);
  const d = db();
  const shown = d.users.some((u) => u.role !== "admin" && u.id !== "anonymous");
  const enabled = d.rules.filter((r) => r.enabled);
  const count = d.messages.filter((m) => !enabled.some((r) => matchGroup(m, r.match))).length;
  return { count, shown };
});

export { unmatched_get as default };
//# sourceMappingURL=unmatched.get.mjs.map
