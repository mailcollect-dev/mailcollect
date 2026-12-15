import { d as defineEventHandler, r as requireAdmin, p as parseBody, a as db, f as fail, n as nextId, b as audit } from '../../../../_/nitro.mjs';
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

const CreateGroup = z.object({
  name: z.string().min(1).max(100),
  memberIds: z.array(z.string()).default([])
});
const index_post = defineEventHandler(async (event) => {
  const admin = requireAdmin(event);
  const body = await parseBody(event, CreateGroup);
  const d = db();
  if (d.groups.some((g) => g.name.toLowerCase() === body.name.toLowerCase())) {
    fail("CONFLICT", "A group with this name already exists");
  }
  for (const m of body.memberIds) {
    if (!d.users.some((u) => u.id === m && u.id !== "anonymous")) fail("VALIDATION", `Unknown member: ${m}`);
  }
  const group = { id: nextId("g"), name: body.name, memberIds: body.memberIds };
  d.groups.push(group);
  audit(admin.email, "group.create", group.name);
  return group;
});

export { index_post as default };
//# sourceMappingURL=index.post.mjs.map
