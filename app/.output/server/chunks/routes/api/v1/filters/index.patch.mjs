import { d as defineEventHandler, o as currentUser, g as getRouterParam, a as db, f as fail, p as parseBody, F as FilterAction, C as ConditionGroup } from '../../../../_/nitro.mjs';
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

const FilterPatch = z.object({
  order: z.number().int().min(0).optional(),
  stop: z.boolean().optional(),
  match: ConditionGroup.optional(),
  actions: z.array(FilterAction).min(1).optional()
});
const index_patch = defineEventHandler(async (event) => {
  const user = currentUser(event);
  const id = getRouterParam(event, "id");
  const filter = db().filters.find((f) => f.id === id && f.userId === user.id);
  if (!filter) fail("NOT_FOUND", "Filter not found");
  const body = await parseBody(event, FilterPatch);
  if (body.order !== void 0) filter.order = body.order;
  if (body.stop !== void 0) filter.stop = body.stop;
  if (body.match !== void 0) filter.match = body.match;
  if (body.actions !== void 0) filter.actions = body.actions;
  return filter;
});

export { index_patch as default };
//# sourceMappingURL=index.patch.mjs.map
