import { d as defineEventHandler, o as currentUser, g as getRouterParam, a as db, E as isVisibleTo, f as fail, p as parseBody, H as stateFor, e as emitLive, y as toSummary, M as MessageStatePatch } from '../../../../../_/nitro.mjs';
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

const state_patch = defineEventHandler(async (event) => {
  const user = currentUser(event);
  const id = getRouterParam(event, "id");
  const msg = db().messages.find((m) => m.id === id);
  if (!msg || !isVisibleTo(msg, user)) fail("NOT_FOUND", "Message not found");
  const patch = await parseBody(event, MessageStatePatch);
  const st = stateFor(user.id, msg.id);
  if (patch.read !== void 0) st.read = patch.read;
  if (patch.starred !== void 0) st.starred = patch.starred;
  if (patch.folderIds !== void 0) {
    const owned = new Set(db().folders.filter((f) => f.userId === user.id).map((f) => f.id));
    for (const fid of patch.folderIds) {
      if (!owned.has(fid)) fail("VALIDATION", `Unknown folder id: ${fid}`);
    }
    st.folderIds = patch.folderIds;
  }
  emitLive({ type: "state_changed", messageId: msg.id });
  return toSummary(msg, user.id);
});

export { state_patch as default };
//# sourceMappingURL=state.patch.mjs.map
