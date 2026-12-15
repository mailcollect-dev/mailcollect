import { d as defineEventHandler, o as currentUser, a as db, v as applyFiltersForUser } from '../../../../_/nitro.mjs';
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

const run_post = defineEventHandler((event) => {
  const user = currentUser(event);
  const d = db();
  let applied = 0;
  for (const msg of d.messages) {
    if (applyFiltersForUser(msg, user.id)) applied += 1;
  }
  return { applied };
});

export { run_post as default };
//# sourceMappingURL=run.post.mjs.map
