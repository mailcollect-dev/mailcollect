import { d as defineEventHandler, r as requireAdmin, p as parseBody, a as db, f as fail, n as nextId, D as DEFAULT_PREFS, h as ensureSystemFolders, b as audit, t as toUserRef, U as UserCreateRequest } from '../../../../_/nitro.mjs';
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

const CreateUser = UserCreateRequest.extend({
  role: z.enum(["admin", "user"]).default("user")
});
const index_post = defineEventHandler(async (event) => {
  var _a;
  const admin = requireAdmin(event);
  const body = await parseBody(event, CreateUser);
  const d = db();
  if (d.users.some((u) => u.email.toLowerCase() === body.email.toLowerCase())) {
    fail("CONFLICT", "A user with this email already exists");
  }
  const user = {
    id: nextId("u"),
    email: body.email,
    name: (_a = body.name) != null ? _a : null,
    role: body.role,
    enabled: true,
    createdAt: (/* @__PURE__ */ new Date()).toISOString(),
    password: body.password
  };
  d.users.push(user);
  d.prefs[user.id] = { ...DEFAULT_PREFS };
  d.states[user.id] = {};
  ensureSystemFolders(d, user.id);
  audit(admin.email, "user.create", `${user.email} (${user.role})`);
  return toUserRef(user);
});

export { index_post as default };
//# sourceMappingURL=index3.post.mjs.map
