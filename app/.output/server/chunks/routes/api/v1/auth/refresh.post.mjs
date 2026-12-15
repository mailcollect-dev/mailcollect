import { d as defineEventHandler, u as requireAuthed, l as destroySession, j as createSession, s as setCookie, k as sessionUser, S as SESSION_COOKIE } from '../../../../_/nitro.mjs';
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

const refresh_post = defineEventHandler(async (event) => {
  const user = requireAuthed(event);
  destroySession(event);
  const token = createSession(user.id);
  setCookie(event, SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 7
  });
  return { accessToken: token, user: sessionUser(user) };
});

export { refresh_post as default };
//# sourceMappingURL=refresh.post.mjs.map
