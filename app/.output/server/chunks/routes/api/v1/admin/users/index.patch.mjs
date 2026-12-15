import { d as defineEventHandler, r as requireAdmin, g as getRouterParam, a as db, f as fail, p as parseBody, b as audit, t as toUserRef } from '../../../../../_/nitro.mjs';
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

const PatchUser = z.object({
  name: z.string().min(1).max(120).nullable().optional(),
  role: z.enum(["admin", "user"]).optional(),
  enabled: z.boolean().optional(),
  password: z.string().min(8).max(500).optional()
});
const index_patch = defineEventHandler(async (event) => {
  const admin = requireAdmin(event);
  const id = getRouterParam(event, "id");
  const d = db();
  const user = d.users.find((u) => u.id === id && u.id !== "anonymous");
  if (!user) fail("NOT_FOUND", "User not found");
  const body = await parseBody(event, PatchUser);
  const admins = d.users.filter((u) => u.role === "admin" && u.enabled);
  const losingAdmin = user.role === "admin" && (body.role === "user" || body.enabled === false);
  if (losingAdmin && admins.length <= 1) fail("CONFLICT", "Instance must keep at least one enabled admin");
  if (user.id === admin.id && (body.role === "user" || body.enabled === false)) {
    fail("CONFLICT", "You cannot demote or disable your own account");
  }
  if (body.name !== void 0) user.name = body.name;
  if (body.role !== void 0) user.role = body.role;
  if (body.enabled !== void 0) user.enabled = body.enabled;
  if (body.password !== void 0) user.password = body.password;
  if (body.enabled === false || body.role) {
    for (const [token, uid] of Object.entries(d.sessions)) {
      if (uid === user.id) delete d.sessions[token];
    }
  }
  audit(admin.email, "user.update", `${user.email} (${Object.keys(body).join(",")})`);
  return toUserRef(user);
});

export { index_patch as default };
//# sourceMappingURL=index.patch.mjs.map
