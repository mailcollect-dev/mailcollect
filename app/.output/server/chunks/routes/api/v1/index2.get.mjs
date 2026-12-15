import { d as defineEventHandler, o as currentUser, a as db } from '../../../_/nitro.mjs';
import 'node:crypto';
import 'unhead/server';
import '../../../_/vue.mjs';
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
  const user = currentUser(event);
  return db().folders.filter((f) => f.userId === user.id).map((f) => ({ id: f.id, name: f.name, system: f.system }));
});

export { index_get as default };
//# sourceMappingURL=index2.get.mjs.map
