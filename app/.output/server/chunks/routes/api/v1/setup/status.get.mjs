import { d as defineEventHandler, a as db } from '../../../../_/nitro.mjs';

const setupStatus_get = defineEventHandler(() => {
  return { needsSetup: !db().users.some((u) => u.role === "admin") };
});

const setupStatus_get$1 = /*#__PURE__*/Object.freeze(/*#__PURE__*/Object.defineProperty({
  __proto__: null,
  default: setupStatus_get
}, Symbol.toStringTag, { value: 'Module' }));

const status_get = /*#__PURE__*/Object.freeze(/*#__PURE__*/Object.defineProperty({
  __proto__: null,
  default: setupStatus_get
}, Symbol.toStringTag, { value: 'Module' }));

export { status_get as a, setupStatus_get$1 as s };
//# sourceMappingURL=status.get.mjs.map
