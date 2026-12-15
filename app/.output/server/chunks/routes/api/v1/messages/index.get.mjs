import { d as defineEventHandler, o as currentUser, g as getRouterParam, a as db, f as fail, E as isVisibleTo, I as toDetail } from '../../../../_/nitro.mjs';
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

const index_get = defineEventHandler((event) => {
  var _a, _b;
  const user = currentUser(event);
  const id = getRouterParam(event, "id");
  const msg = db().messages.find((m) => m.id === id);
  if (!msg) fail("NOT_FOUND", "Message not found");
  if (!isVisibleTo(msg, user)) fail("NOT_FOUND", "Message not found (hidden by visibility rules)");
  if ((_b = (_a = db().states[user.id]) == null ? void 0 : _a[msg.id]) == null ? void 0 : _b.deleted) fail("NOT_FOUND", "Message deleted for this user");
  return toDetail(msg, user.id);
});

export { index_get as default };
//# sourceMappingURL=index.get.mjs.map
