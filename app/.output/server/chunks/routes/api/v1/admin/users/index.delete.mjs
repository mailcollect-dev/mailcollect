import { d as defineEventHandler, r as requireAdmin, g as getRouterParam, f as fail, a as db, b as audit } from '../../../../../_/nitro.mjs';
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

const index_delete = defineEventHandler((event) => {
  const admin = requireAdmin(event);
  const id = getRouterParam(event, "id");
  if (!id) fail("NOT_FOUND", "User not found");
  const d = db();
  const user = d.users.find((u) => u.id === id && u.id !== "anonymous");
  if (!user) fail("NOT_FOUND", "User not found");
  if (user.role === "admin" && d.users.filter((u) => u.role === "admin").length <= 1) {
    fail("CONFLICT", "Instance must keep at least one admin");
  }
  if (user.id === admin.id) fail("CONFLICT", "You cannot delete your own account");
  d.users = d.users.filter((u) => u.id !== id);
  delete d.states[id];
  delete d.prefs[id];
  d.filters = d.filters.filter((f) => f.userId !== id);
  d.groups.forEach((g) => {
    g.memberIds = g.memberIds.filter((m) => m !== id);
  });
  audit(admin.email, "user.delete", user.email);
  return { ok: true };
});

export { index_delete as default };
//# sourceMappingURL=index.delete.mjs.map
