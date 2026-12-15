import { d as defineEventHandler, o as currentUser, g as getRouterParam, a as db, f as fail } from '../../../../_/nitro.mjs';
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

const index_delete = defineEventHandler((event) => {
  const user = currentUser(event);
  const id = getRouterParam(event, "id");
  const d = db();
  const idx = d.filters.findIndex((f) => f.id === id && f.userId === user.id);
  if (idx === -1) fail("NOT_FOUND", "Filter not found");
  d.filters.splice(idx, 1);
  return { ok: true };
});

export { index_delete as default };
//# sourceMappingURL=index.delete.mjs.map
