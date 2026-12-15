import { d as defineEventHandler, r as requireAdmin, p as parseBody, a as db, b as audit, e as emitLive, A as AdminSettingsPatch } from '../../../../_/nitro.mjs';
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

const SettingsPatch = z.intersection(
  AdminSettingsPatch,
  z.object({
    retentionDays: z.number().int().min(0).nullable().optional(),
    maxMessageCount: z.number().int().min(0).nullable().optional(),
    maxStoreSizeMb: z.number().int().min(0).nullable().optional(),
    anonymousEnabled: z.boolean().optional(),
    seededAllowAllActive: z.boolean().optional(),
    linkCheckEnabled: z.boolean().optional()
  })
);
const index_patch = defineEventHandler(async (event) => {
  const admin = requireAdmin(event);
  const patch = await parseBody(event, SettingsPatch);
  const d = db();
  const s = d.settings;
  const setSeed = (active) => {
    s.seededAllowAllActive = active;
    const seed = d.rules.find((r) => r.id === "rule_seed_allow_all");
    if (seed) seed.enabled = active;
    emitLive({ type: "rule_changed" });
  };
  if (patch.anonymousVisibility !== void 0) {
    const active = patch.anonymousVisibility === "allow_all";
    if (active) s.anonymousEnabled = true;
    setSeed(active);
  }
  if (patch.retention !== void 0) {
    const r = patch.retention;
    if (r.ttlSeconds !== void 0) s.retentionDays = r.ttlSeconds === null ? null : Math.round(r.ttlSeconds / 86400);
    if (r.maxCount !== void 0) s.maxMessageCount = r.maxCount;
    if (r.maxSizeBytes !== void 0) s.maxStoreSizeMb = r.maxSizeBytes === null ? null : Math.round(r.maxSizeBytes / 1048576);
  }
  if (patch.retentionDays !== void 0) s.retentionDays = patch.retentionDays;
  if (patch.maxMessageCount !== void 0) s.maxMessageCount = patch.maxMessageCount;
  if (patch.maxStoreSizeMb !== void 0) s.maxStoreSizeMb = patch.maxStoreSizeMb;
  if (patch.anonymousEnabled !== void 0) s.anonymousEnabled = patch.anonymousEnabled;
  if (patch.linkCheckEnabled !== void 0) s.linkCheckEnabled = patch.linkCheckEnabled;
  if (patch.seededAllowAllActive !== void 0) setSeed(patch.seededAllowAllActive);
  audit(admin.email, "settings.update", Object.keys(patch).join(","));
  return { ...s, anonymousVisibility: s.seededAllowAllActive ? "allow_all" : "restricted" };
});

export { index_patch as default };
//# sourceMappingURL=index.patch.mjs.map
