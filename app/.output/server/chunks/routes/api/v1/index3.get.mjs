import { d as defineEventHandler, o as currentUser, J as parseListQuery, w as scopedMessages, K as paginate, y as toSummary } from '../../../_/nitro.mjs';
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
  const q = parseListQuery(event);
  const all = scopedMessages(user, q);
  const { slice, next } = paginate(all, q.limit, q.cursor);
  return { items: slice.map((m) => toSummary(m, user.id)), nextCursor: next, total: all.length };
});

export { index_get as default };
//# sourceMappingURL=index3.get.mjs.map
