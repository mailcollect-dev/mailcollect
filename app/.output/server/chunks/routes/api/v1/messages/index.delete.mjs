import { d as defineEventHandler, o as currentUser, g as getRouterParam, a as db, E as isVisibleTo, f as fail, H as stateFor, e as emitLive, y as toSummary } from '../../../../_/nitro.mjs';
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
  const msg = db().messages.find((m) => m.id === id);
  if (!msg || !isVisibleTo(msg, user)) fail("NOT_FOUND", "Message not found");
  stateFor(user.id, msg.id).deleted = true;
  emitLive({ type: "state_changed", messageId: msg.id });
  return toSummary(msg, user.id);
});

export { index_delete as default };
//# sourceMappingURL=index.delete.mjs.map
