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
  var _a;
  const user = currentUser(event);
  const id = getRouterParam(event, "id");
  const d = db();
  const folder = d.folders.find((f) => f.id === id && f.userId === user.id);
  if (!folder) fail("NOT_FOUND", "Folder not found");
  if (folder.system) fail("VALIDATION", "System folders cannot be deleted");
  d.folders = d.folders.filter((f) => f.id !== id);
  for (const st of Object.values((_a = d.states[user.id]) != null ? _a : {})) {
    st.folderIds = st.folderIds.filter((fid) => fid !== id);
  }
  return { ok: true };
});

export { index_delete as default };
//# sourceMappingURL=index.delete.mjs.map
