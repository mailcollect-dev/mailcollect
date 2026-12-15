import { d as defineEventHandler, o as currentUser, a as db, w as scopedMessages } from '../../../../_/nitro.mjs';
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

const counts_get = defineEventHandler((event) => {
  const user = currentUser(event);
  const d = db();
  const unread = (folder) => scopedMessages(user, { folder }).filter((m) => {
    var _a, _b;
    return !((_b = (_a = d.states[user.id]) == null ? void 0 : _a[m.id]) == null ? void 0 : _b.read);
  }).length;
  const counts = {
    inbox: unread("inbox"),
    starred: unread("starred"),
    archive: unread("archive")
  };
  for (const f of d.folders.filter((x) => x.userId === user.id && !x.system)) {
    counts[f.id] = unread(f.id);
  }
  return { counts };
});

export { counts_get as default };
//# sourceMappingURL=counts.get.mjs.map
