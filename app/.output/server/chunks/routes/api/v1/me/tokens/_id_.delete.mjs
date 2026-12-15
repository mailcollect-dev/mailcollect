import { d as defineEventHandler, u as requireAuthed, g as getRouterParam, a as db, f as fail, b as audit } from '../../../../../_/nitro.mjs';

const _id__delete$1 = defineEventHandler((event) => {
  var _a, _b;
  const user = requireAuthed(event);
  const id = getRouterParam(event, "id");
  const d = db();
  const idx = d.tokens.findIndex((t) => t.info.id === id && t.userId === user.id);
  if (idx === -1) fail("NOT_FOUND", "Token not found");
  const [removed] = d.tokens.splice(idx, 1);
  audit(user.email, "token.revoke", (_b = (_a = removed == null ? void 0 : removed.info.label) != null ? _a : id) != null ? _b : "");
  return { ok: true };
});

const _id__delete$2 = /*#__PURE__*/Object.freeze(/*#__PURE__*/Object.defineProperty({
  __proto__: null,
  default: _id__delete$1
}, Symbol.toStringTag, { value: 'Module' }));

const _id__delete = /*#__PURE__*/Object.freeze(/*#__PURE__*/Object.defineProperty({
  __proto__: null,
  default: _id__delete$1
}, Symbol.toStringTag, { value: 'Module' }));

export { _id__delete$2 as _, _id__delete as a };
//# sourceMappingURL=_id_.delete.mjs.map
