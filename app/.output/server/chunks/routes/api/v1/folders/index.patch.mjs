import { d as defineEventHandler, o as currentUser, g as getRouterParam, a as db, f as fail, p as parseBody } from '../../../../_/nitro.mjs';
import { z } from 'zod';
import 'node:crypto';
import 'unhead/server';
import '../../../../_/vue.mjs';
import 'unhead/legacy';
import 'unhead/plugins';
import 'node:http';
import 'node:https';
import 'node:events';
import 'node:buffer';
import 'node:fs';
import 'node:url';
import '@iconify/utils';
import 'consola';
import 'node:path';

const RenameFolder = z.object({ name: z.string().min(1).max(100) });
const index_patch = defineEventHandler(async (event) => {
  const user = currentUser(event);
  const id = getRouterParam(event, "id");
  const folder = db().folders.find((f) => f.id === id && f.userId === user.id);
  if (!folder) fail("NOT_FOUND", "Folder not found");
  if (folder.system) fail("VALIDATION", "System folders cannot be renamed");
  const body = await parseBody(event, RenameFolder);
  folder.name = body.name;
  return { id: folder.id, name: folder.name, system: folder.system };
});

export { index_patch as default };
//# sourceMappingURL=index.patch.mjs.map
