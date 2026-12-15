import { d as defineEventHandler, r as requireAdmin, g as getRouterParam, a as db, f as fail, p as parseBody, b as audit, e as emitLive, C as ConditionGroup, R as RuleTarget } from '../../../../../_/nitro.mjs';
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

const RulePatch = z.object({
  kind: z.enum(["allow", "deny"]).optional(),
  targets: z.array(RuleTarget).min(1).optional(),
  match: ConditionGroup.optional(),
  enabled: z.boolean().optional()
});
const index_patch = defineEventHandler(async (event) => {
  const admin = requireAdmin(event);
  const id = getRouterParam(event, "id");
  const d = db();
  const rule = d.rules.find((r) => r.id === id);
  if (!rule) fail("NOT_FOUND", "Rule not found");
  const body = await parseBody(event, RulePatch);
  if (body.targets) {
    for (const t of body.targets) {
      if (t.kind === "user" && !d.users.some((u) => u.id === t.userId && u.id !== "anonymous")) {
        fail("VALIDATION", `Unknown target user: ${t.userId}`);
      }
      if (t.kind === "group" && !d.groups.some((g) => g.id === t.groupId)) {
        fail("VALIDATION", `Unknown target group: ${t.groupId}`);
      }
    }
  }
  if (body.kind) rule.kind = body.kind;
  if (body.targets) rule.targets = body.targets;
  if (body.match) rule.match = body.match;
  if (body.enabled !== void 0) rule.enabled = body.enabled;
  if (rule.id === "rule_seed_allow_all") d.settings.seededAllowAllActive = rule.enabled;
  audit(admin.email, "rule.update", `${rule.kind} rule ${rule.id}`);
  emitLive({ type: "rule_changed" });
  return rule;
});

export { index_patch as default };
//# sourceMappingURL=index.patch.mjs.map
