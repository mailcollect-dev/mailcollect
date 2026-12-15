import { d as defineEventHandler, r as requireAdmin, g as getRouterParam, a as db, f as fail, p as parseBody, b as audit } from '../../../../../_/nitro.mjs';
import { z } from 'zod';
import 'node:crypto';
import 'unhead/server';
import '../../../../../_/vue.mjs';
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

const PatchGroup = z.object({
  name: z.string().min(1).max(100).optional(),
  memberIds: z.array(z.string()).optional()
});
const index_patch = defineEventHandler(async (event) => {
  const admin = requireAdmin(event);
  const id = getRouterParam(event, "id");
  const d = db();
  const group = d.groups.find((g) => g.id === id);
  if (!group) fail("NOT_FOUND", "Group not found");
  const body = await parseBody(event, PatchGroup);
  if (body.memberIds) {
    for (const m of body.memberIds) {
      if (!d.users.some((u) => u.id === m && u.id !== "anonymous")) fail("VALIDATION", `Unknown member: ${m}`);
    }
  }
  if (body.name) group.name = body.name;
  if (body.memberIds) group.memberIds = body.memberIds;
  audit(admin.email, "group.update", group.name);
  return group;
});

export { index_patch as default };
//# sourceMappingURL=index.patch.mjs.map
