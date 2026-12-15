import { d as defineEventHandler, o as currentUser, z as getQuery, f as fail, w as scopedMessages, K as paginate, y as toSummary } from '../../../_/nitro.mjs';
import 'node:crypto';
import 'unhead/server';
import '../../../_/vue.mjs';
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

const index_get = defineEventHandler((event) => {
  const user = currentUser(event);
  const q = getQuery(event);
  const query = typeof q.q === "string" ? q.q.trim() : "";
  if (!query) fail("VALIDATION", 'Query parameter "q" is required');
  const all = scopedMessages(user, { query, folder: typeof q.folder === "string" ? q.folder : void 0 });
  const { slice, next } = paginate(all, 50);
  return { items: slice.map((m) => toSummary(m, user.id)), nextCursor: next, total: all.length };
});

export { index_get as default };
//# sourceMappingURL=index4.get.mjs.map
