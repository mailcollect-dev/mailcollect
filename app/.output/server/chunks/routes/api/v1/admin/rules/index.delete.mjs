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
  const rule = d.rules.find((r) => r.id === id);
  if (!rule) fail("NOT_FOUND", "Rule not found");
  d.rules = d.rules.filter((r) => r.id !== id);
  if (id === "rule_seed_allow_all") d.settings.seededAllowAllActive = false;
  audit(admin.email, "rule.delete", rule.id);
  emitLive({ type: "rule_changed" });
  return { ok: true };
});

export { index_delete as default };
//# sourceMappingURL=index.delete.mjs.map
