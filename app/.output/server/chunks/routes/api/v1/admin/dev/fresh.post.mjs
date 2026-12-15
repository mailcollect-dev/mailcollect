import { d as defineEventHandler, r as requireAdmin, b as audit, a as db, c as reseed } from '../../../../../_/nitro.mjs';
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

const fresh_post = defineEventHandler((event) => {
  const admin = requireAdmin(event);
  audit(admin.email, "dev.reset-fresh", "mock instance wiped to first-run state");
  reseed();
  const d = db();
  d.users = d.users.filter((u) => u.id === "anonymous");
  for (const id of Object.keys(d.states)) if (id !== "anonymous") delete d.states[id];
  for (const id of Object.keys(d.prefs)) if (id !== "anonymous") delete d.prefs[id];
  d.filters = [];
  d.tokens = [];
  d.sessions = {};
  d.audit.unshift({
    id: "aud_fresh",
    at: (/* @__PURE__ */ new Date()).toISOString(),
    actorEmail: admin.email,
    action: "dev.reset-fresh",
    target: "no-admin instance"
  });
  return { ok: true };
});

export { fresh_post as default };
//# sourceMappingURL=fresh.post.mjs.map
