import { d as defineEventHandler, o as currentUser, g as getRouterParam, a as db, E as isVisibleTo, f as fail } from '../../../../../_/nitro.mjs';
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

const attachments_get = defineEventHandler((event) => {
  const user = currentUser(event);
  const id = getRouterParam(event, "id");
  const msg = db().messages.find((m) => m.id === id);
  if (!msg || !isVisibleTo(msg, user)) fail("NOT_FOUND", "Message not found");
  return msg.attachments.map((a) => ({
    id: a.id,
    filename: a.filename,
    mimeType: a.mimeType,
    size: Math.round(a.dataB64.length * 3 / 4)
  }));
});

export { attachments_get as default };
//# sourceMappingURL=attachments.get.mjs.map
