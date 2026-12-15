import { d as defineEventHandler, o as currentUser, p as parseBody, a as db, D as DEFAULT_PREFS } from '../../../../_/nitro.mjs';
import { z } from 'zod';

const PrefsPatch = z.object({
  theme: z.enum(["system", "light", "dark"]).optional(),
  shortcutsEnabled: z.boolean().optional(),
  threadingEnabled: z.boolean().optional(),
  splitView: z.boolean().optional(),
  lastMessageTab: z.enum(["html", "text", "raw"]).optional(),
  adminWarningSeen: z.boolean().optional()
});
const preferences_patch = defineEventHandler(async (event) => {
  var _a;
  const user = currentUser(event);
  const patch = await parseBody(event, PrefsPatch);
  const d = db();
  const current = { ...DEFAULT_PREFS, ...(_a = d.prefs[user.id]) != null ? _a : {} };
  const next = { ...current, ...patch };
  d.prefs[user.id] = next;
  return next;
});

const preferences_patch$1 = /*#__PURE__*/Object.freeze(/*#__PURE__*/Object.defineProperty({
  __proto__: null,
  default: preferences_patch
}, Symbol.toStringTag, { value: 'Module' }));

const prefs_patch = /*#__PURE__*/Object.freeze(/*#__PURE__*/Object.defineProperty({
  __proto__: null,
  default: preferences_patch
}, Symbol.toStringTag, { value: 'Module' }));

export { prefs_patch as a, preferences_patch$1 as p };
//# sourceMappingURL=prefs.patch.mjs.map
