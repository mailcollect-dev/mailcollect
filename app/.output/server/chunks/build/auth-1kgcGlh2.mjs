import { am as _plugin_vue_export_helper_default, s as server_renderer_exports, v as vue_exports, d as _sfc_main$13 } from '../virtual/entry.mjs';
import 'node:module';
import 'node:http';
import 'node:https';
import 'node:zlib';
import 'node:stream';
import 'node:buffer';
import 'node:util';
import 'node:url';
import 'node:net';
import 'node:fs';
import 'node:path';
import '../_/nitro.mjs';
import 'node:crypto';
import 'unhead/server';
import '../_/vue.mjs';
import 'unhead/legacy';
import 'unhead/plugins';
import 'zod';
import 'node:events';
import '@iconify/utils';
import 'consola';

// app/layouts/auth.vue
var _sfc_main = {};
function _sfc_ssrRender(_ctx, _push, _parent, _attrs) {
	_push(`<div${(0, server_renderer_exports.ssrRenderAttrs)((0, vue_exports.mergeProps)({ class: "min-h-screen flex items-center justify-center bg-default p-4" }, _attrs))}><div class="w-full max-w-md"><div class="flex items-center gap-3 mb-6 justify-center">`);
	_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$13, {
		name: "i-lucide-inbox",
		class: "size-8 text-primary"
	}, null, _parent));
	_push(`<span class="text-2xl font-semibold tracking-tight">MailCollect</span></div>`);
	(0, server_renderer_exports.ssrRenderSlot)(_ctx.$slots, "default", {}, null, _push, _parent);
	_push(`<p class="text-xs text-dimmed text-center mt-8"> Mail trap for development — captures outgoing mail, never delivers it. </p></div></div>`);
}
var _sfc_setup = _sfc_main.setup;
_sfc_main.setup = (props, ctx) => {
	const ssrContext = (0, vue_exports.useSSRContext)();
	(ssrContext.modules || (ssrContext.modules = /* @__PURE__ */ new Set())).add("layouts/auth.vue");
	return _sfc_setup ? _sfc_setup(props, ctx) : void 0;
};
var auth_default = /*#__PURE__*/ _plugin_vue_export_helper_default(_sfc_main, [["ssrRender", _sfc_ssrRender]]);

export { auth_default as default };
//# sourceMappingURL=auth-1kgcGlh2.mjs.map
