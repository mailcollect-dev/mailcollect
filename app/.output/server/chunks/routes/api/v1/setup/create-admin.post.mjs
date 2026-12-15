import { d as defineEventHandler, a as db, f as fail, p as parseBody, n as nextId, D as DEFAULT_PREFS, h as ensureSystemFolders, j as createSession, s as setCookie, b as audit, k as sessionUser, S as SESSION_COOKIE } from '../../../../_/nitro.mjs';
import { z } from 'zod';

const CreateAdmin = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(500),
  name: z.string().min(1).max(120).optional()
});
const createAdmin_post$1 = defineEventHandler(async (event) => {
  var _a;
  const d = db();
  if (d.users.some((u) => u.role === "admin")) fail("CONFLICT", "Setup already completed \u2014 an admin account exists");
  const body = await parseBody(event, CreateAdmin);
  if (d.users.some((u) => u.email.toLowerCase() === body.email.toLowerCase())) {
    fail("CONFLICT", "A user with this email already exists");
  }
  const user = {
    id: nextId("u"),
    email: body.email,
    name: (_a = body.name) != null ? _a : null,
    role: "admin",
    enabled: true,
    createdAt: (/* @__PURE__ */ new Date()).toISOString(),
    password: body.password
  };
  d.users.push(user);
  d.prefs[user.id] = { ...DEFAULT_PREFS };
  d.states[user.id] = {};
  ensureSystemFolders(d, user.id);
  const token = createSession(user.id);
  setCookie(event, SESSION_COOKIE, token, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 7 });
  audit(user.email, "auth.setup-admin", "first admin created via setup wizard");
  return { accessToken: token, user: sessionUser(user) };
});

const createAdmin_post$2 = /*#__PURE__*/Object.freeze(/*#__PURE__*/Object.defineProperty({
  __proto__: null,
  default: createAdmin_post$1
}, Symbol.toStringTag, { value: 'Module' }));

const createAdmin_post = /*#__PURE__*/Object.freeze(/*#__PURE__*/Object.defineProperty({
  __proto__: null,
  default: createAdmin_post$1
}, Symbol.toStringTag, { value: 'Module' }));

export { createAdmin_post as a, createAdmin_post$2 as c };
//# sourceMappingURL=create-admin.post.mjs.map
