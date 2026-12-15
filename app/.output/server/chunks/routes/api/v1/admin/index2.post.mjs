import { d as defineEventHandler, C as ConditionGroup, R as RuleTarget, r as requireAdmin, p as parseBody, a as db, n as nextId, b as audit, e as emitLive, f as fail } from '../../../../_/nitro.mjs';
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

const RuleInput = z.object({
  kind: z.enum(["allow", "deny"]),
  targets: z.array(RuleTarget).min(1),
  match: ConditionGroup,
  enabled: z.boolean().optional()
});
function validateTargets(d, targets) {
  for (const t of targets) {
    if (t.kind === "user" && !d.users.some((u) => u.id === t.userId && u.id !== "anonymous")) {
      fail("VALIDATION", `Unknown target user: ${t.userId}`);
    }
    if (t.kind === "group" && !d.groups.some((g) => g.id === t.groupId)) {
      fail("VALIDATION", `Unknown target group: ${t.groupId}`);
    }
  }
}
const index_post = defineEventHandler(async (event) => {
  var _a;
  const admin = requireAdmin(event);
  const body = await parseBody(event, RuleInput);
  const d = db();
  validateTargets(d, body.targets);
  const rule = {
    id: nextId("rule"),
    kind: body.kind,
    targets: body.targets,
    match: body.match,
    enabled: (_a = body.enabled) != null ? _a : true
  };
  d.rules.push(rule);
  audit(admin.email, "rule.create", `${rule.kind} rule ${rule.id}`);
  emitLive({ type: "rule_changed" });
  return rule;
});

export { RuleInput, index_post as default };
//# sourceMappingURL=index2.post.mjs.map
