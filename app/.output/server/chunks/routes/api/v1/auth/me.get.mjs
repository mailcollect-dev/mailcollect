import { d as defineEventHandler, o as currentUser, q as isAnonymous, k as sessionUser } from '../../../../_/nitro.mjs';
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

const me_get = defineEventHandler((event) => {
  const user = currentUser(event);
  return { user: isAnonymous(user) ? null : sessionUser(user) };
});

export { me_get as default };
//# sourceMappingURL=me.get.mjs.map
