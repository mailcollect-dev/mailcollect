import { d as defineEventHandler, r as requireAdmin, a as db, t as toUserRef } from '../../../../_/nitro.mjs';
import 'node:crypto';
import 'unhead/server';
import '../../../../_/vue.mjs';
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

const index_get = defineEventHandler((event) => {
  requireAdmin(event);
  return db().users.filter((u) => u.id !== "anonymous").map(toUserRef);
});

export { index_get as default };
//# sourceMappingURL=index5.get.mjs.map
