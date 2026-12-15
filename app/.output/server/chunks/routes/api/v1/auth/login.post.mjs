import { d as defineEventHandler, p as parseBody, a as db, f as fail, j as createSession, s as setCookie, b as audit, k as sessionUser, L as LoginRequest, S as SESSION_COOKIE } from '../../../../_/nitro.mjs';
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

const login_post = defineEventHandler(async (event) => {
  const body = await parseBody(event, LoginRequest);
  const d = db();
  const user = d.users.find((u) => u.email.toLowerCase() === body.email.toLowerCase() && u.id !== "anonymous");
  if (!user || user.password !== body.password) fail("AUTH_INVALID", "Invalid email or password");
  if (!user.enabled) fail("AUTH_REQUIRED", "This account has been disabled");
  const token = createSession(user.id);
  setCookie(event, SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 7
  });
  if (user.role === "admin") audit(user.email, "auth.login", "admin session");
  return { accessToken: token, user: sessionUser(user) };
});

export { login_post as default };
//# sourceMappingURL=login.post.mjs.map
