import { d as defineEventHandler, C as ConditionGroup, F as FilterAction, o as currentUser, f as fail, p as parseBody, a as db, n as nextId } from '../../../_/nitro.mjs';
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

const FilterInput = z.object({
  order: z.number().int().min(0).optional(),
  stop: z.boolean().optional(),
  match: ConditionGroup,
  actions: z.array(FilterAction).min(1)
});
const index_post = defineEventHandler(async (event) => {
  var _a, _b;
  const user = currentUser(event);
  if (user.id === "anonymous") fail("AUTH_REQUIRED", "Anonymous cannot own filters");
  const body = await parseBody(event, FilterInput);
  const d = db();
  for (const a of body.actions) {
    if (a.type === "moveTo") {
      for (const fid of a.folderIds) {
        if (!d.folders.some((f) => f.id === fid && f.userId === user.id)) {
          fail("VALIDATION", `Unknown folder id: ${fid}`);
        }
      }
    }
  }
  const filter = {
    id: nextId("flt"),
    userId: user.id,
    order: (_a = body.order) != null ? _a : d.filters.filter((f) => f.userId === user.id).length,
    stop: (_b = body.stop) != null ? _b : false,
    match: body.match,
    actions: body.actions
  };
  d.filters.push(filter);
  return filter;
});

export { FilterInput, index_post as default };
//# sourceMappingURL=index.post.mjs.map
