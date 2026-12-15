import { d as defineEventHandler, z as getQuery, B as eventsSince } from '../../../../_/nitro.mjs';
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

const events_get = defineEventHandler((event) => {
  const q = getQuery(event);
  const since = typeof q.since === "string" ? Number(q.since) || 0 : 0;
  return eventsSince(since);
});

export { events_get as default };
//# sourceMappingURL=events.get.mjs.map
