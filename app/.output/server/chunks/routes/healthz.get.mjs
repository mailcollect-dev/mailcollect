import { d as defineEventHandler } from '../_/nitro.mjs';
import 'node:crypto';
import 'unhead/server';
import '../_/vue.mjs';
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

const healthz_get = defineEventHandler(() => ({ ok: true, service: "mailcollect-app-mock" }));

export { healthz_get as default };
//# sourceMappingURL=healthz.get.mjs.map
