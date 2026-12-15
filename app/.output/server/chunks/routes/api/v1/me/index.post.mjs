import { d as defineEventHandler, u as requireAuthed, p as parseBody, a as db, n as nextId, b as audit, aF as ApiTokenCreateRequest } from '../../../../_/nitro.mjs';
import { randomBytes } from 'node:crypto';

const index_post$1 = defineEventHandler(async (event) => {
  var _a, _b;
  const user = requireAuthed(event);
  const body = await parseBody(event, ApiTokenCreateRequest);
  const d = db();
  const token = `mc_${randomBytes(16).toString("base64url")}`;
  const info = {
    id: nextId("tok"),
    label: (_a = body.label) != null ? _a : "unnamed",
    prefix: `${token.slice(0, 11)}\u2026`,
    createdAt: (/* @__PURE__ */ new Date()).toISOString(),
    expiresAt: (_b = body.expiresAt) != null ? _b : null
  };
  d.tokens.push({ token, userId: user.id, info });
  audit(user.email, "token.create", info.label);
  return { token, info };
});

const index_post$2 = /*#__PURE__*/Object.freeze(/*#__PURE__*/Object.defineProperty({
  __proto__: null,
  default: index_post$1
}, Symbol.toStringTag, { value: 'Module' }));

const index_post = /*#__PURE__*/Object.freeze(/*#__PURE__*/Object.defineProperty({
  __proto__: null,
  default: index_post$1
}, Symbol.toStringTag, { value: 'Module' }));

export { index_post as a, index_post$2 as i };
//# sourceMappingURL=index.post.mjs.map
