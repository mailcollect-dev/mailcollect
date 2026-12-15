import { d as defineEventHandler, r as requireAdmin, a as db } from '../../../../_/nitro.mjs';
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
  return db().audit.slice(0, 200);
});

export { index_get as default };
//# sourceMappingURL=index.get.mjs.map
