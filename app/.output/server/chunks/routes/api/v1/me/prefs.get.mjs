import { d as defineEventHandler, o as currentUser, D as DEFAULT_PREFS, a as db } from '../../../../_/nitro.mjs';

const preferences_get = defineEventHandler((event) => {
  var _a;
  const user = currentUser(event);
  return { ...DEFAULT_PREFS, ...(_a = db().prefs[user.id]) != null ? _a : {} };
});

const preferences_get$1 = /*#__PURE__*/Object.freeze(/*#__PURE__*/Object.defineProperty({
  __proto__: null,
  default: preferences_get
}, Symbol.toStringTag, { value: 'Module' }));

const prefs_get = /*#__PURE__*/Object.freeze(/*#__PURE__*/Object.defineProperty({
  __proto__: null,
  default: preferences_get
}, Symbol.toStringTag, { value: 'Module' }));

export { prefs_get as a, preferences_get$1 as p };
//# sourceMappingURL=prefs.get.mjs.map
