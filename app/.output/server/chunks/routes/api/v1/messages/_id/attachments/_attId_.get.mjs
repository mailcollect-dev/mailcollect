import { d as defineEventHandler, o as currentUser, g as getRouterParam, a as db, E as isVisibleTo, f as fail, G as setResponseHeader } from '../../../../../../_/nitro.mjs';
import 'node:crypto';
import 'unhead/server';
import '../../../../../../_/vue.mjs';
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

const _attId__get = defineEventHandler((event) => {
  const user = currentUser(event);
  const id = getRouterParam(event, "id");
  const attId = getRouterParam(event, "attId");
  const msg = db().messages.find((m) => m.id === id);
  if (!msg || !isVisibleTo(msg, user)) fail("NOT_FOUND", "Message not found");
  const att = msg.attachments.find((a) => a.id === attId);
  if (!att) fail("NOT_FOUND", "Attachment not found");
  setResponseHeader(event, "content-type", att.mimeType);
  setResponseHeader(event, "content-disposition", `attachment; filename="${att.filename}"`);
  return Buffer.from(att.dataB64, "base64");
});

export { _attId__get as default };
//# sourceMappingURL=_attId_.get.mjs.map
