import { d as defineEventHandler, u as requireAuthed, a as db } from '../../../../_/nitro.mjs';

const index_get$1 = defineEventHandler((event) => {
  const user = requireAuthed(event);
  return db().tokens.filter((t) => t.userId === user.id).map((t) => t.info);
});

const index_get$2 = /*#__PURE__*/Object.freeze(/*#__PURE__*/Object.defineProperty({
  __proto__: null,
  default: index_get$1
}, Symbol.toStringTag, { value: 'Module' }));

const index_get = /*#__PURE__*/Object.freeze(/*#__PURE__*/Object.defineProperty({
  __proto__: null,
  default: index_get$1
}, Symbol.toStringTag, { value: 'Module' }));

export { index_get as a, index_get$2 as i };
//# sourceMappingURL=index.get.mjs.map
