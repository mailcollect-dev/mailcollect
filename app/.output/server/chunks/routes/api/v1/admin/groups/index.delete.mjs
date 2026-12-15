import { d as defineEventHandler, r as requireAdmin, g as getRouterParam, a as db, f as fail, b as audit, e as emitLive } from '../../../../../_/nitro.mjs';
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
  const d = db();
  const group = d.groups.find((g) => g.id === id);
  if (!group) fail("NOT_FOUND", "Group not found");
  d.groups = d.groups.filter((g) => g.id !== id);
  for (const rule of d.rules) {
    rule.targets = rule.targets.filter((t) => !(t.kind === "group" && t.groupId === id));
  }
  d.rules = d.rules.filter((r) => r.targets.length > 0);
  audit(admin.email, "group.delete", group.name);
  emitLive({ type: "rule_changed" });
  return { ok: true };
});

export { index_delete as default };
//# sourceMappingURL=index.delete.mjs.map
