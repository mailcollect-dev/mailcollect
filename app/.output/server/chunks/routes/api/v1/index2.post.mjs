import { d as defineEventHandler, o as currentUser, p as parseBody, a as db, f as fail, n as nextId } from '../../../_/nitro.mjs';
import { z } from 'zod';
import 'node:crypto';
import 'unhead/server';
import '../../../_/vue.mjs';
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

const CreateFolder = z.object({ name: z.string().min(1).max(100) });
const index_post = defineEventHandler(async (event) => {
  const user = currentUser(event);
  const body = await parseBody(event, CreateFolder);
  const d = db();
  if (d.folders.some((f) => f.userId === user.id && f.name.toLowerCase() === body.name.toLowerCase())) {
    fail("CONFLICT", "A folder with this name already exists");
  }
  const folder = { id: nextId(`f_${user.id}`), userId: user.id, name: body.name, system: false };
  d.folders.push(folder);
  return { id: folder.id, name: folder.name, system: folder.system };
});

export { index_post as default };
//# sourceMappingURL=index2.post.mjs.map
