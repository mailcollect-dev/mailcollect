import { v as vue_exports, s as server_renderer_exports, a as ssrRenderList } from '../virtual/entry.mjs';
import { _ as _sfc_main } from './Alert-BWMmgL1s.mjs';
import { _ as _sfc_main$1 } from './Skeleton-Boe6eoni.mjs';
import { E as EmptyState_default } from './EmptyState--b54MQF3.mjs';
import { T as formatFullDate } from '../_/nitro.mjs';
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
import 'node:crypto';
import 'unhead/server';
import '../_/vue.mjs';
import 'unhead/legacy';
import 'unhead/plugins';
import 'zod';
import 'node:events';
import '@iconify/utils';
import 'consola';

// app/pages/admin/audit.vue?vue&type=script&setup=true&lang.ts
var audit_vue_vue_type_script_setup_true_lang_default = /*@__PURE__*/ (0, vue_exports.defineComponent)({
	__name: "audit",
	__ssrInlineRender: true,
	setup(__props) {
		const entries = (0, vue_exports.ref)([]);
		const loading = (0, vue_exports.ref)(true);
		const error = (0, vue_exports.ref)("");
		return (_ctx, _push, _parent, _attrs) => {
			_push(`<div${(0, server_renderer_exports.ssrRenderAttrs)((0, vue_exports.mergeProps)({ class: "max-w-4xl mx-auto p-4 pb-16" }, _attrs))}><h1 class="text-xl font-semibold mb-4">Audit log</h1><p class="text-sm text-muted mb-4">Admin-level actions: user / group / rule / webhook / settings changes — who, when, what.</p>`);
			if ((0, vue_exports.unref)(error)) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main, {
				color: "error",
				variant: "subtle",
				icon: "i-lucide-triangle-alert",
				title: "Could not load audit log",
				description: (0, vue_exports.unref)(error),
				class: "mb-3"
			}, null, _parent));
			else _push(`<!---->`);
			if ((0, vue_exports.unref)(loading)) {
				_push(`<div class="space-y-2"><!--[-->`);
				ssrRenderList(6, (i) => {
					_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$1, {
						key: i,
						class: "h-10 w-full rounded"
					}, null, _parent));
				});
				_push(`<!--]--></div>`);
			} else if (!(0, vue_exports.unref)(entries).length) _push((0, server_renderer_exports.ssrRenderComponent)(EmptyState_default, {
				icon: "i-lucide-scroll-text",
				color: "neutral",
				title: "Nothing logged"
			}, null, _parent));
			else {
				_push(`<div class="divide-y divide-default border border-default rounded-lg overflow-hidden"><!--[-->`);
				ssrRenderList((0, vue_exports.unref)(entries), (a) => {
					_push(`<div class="flex flex-wrap gap-x-3 gap-y-1 px-3 py-2 text-sm bg-default"><span class="text-dimmed shrink-0 w-40">${(0, server_renderer_exports.ssrInterpolate)((0, vue_exports.unref)(formatFullDate)(a.at))}</span><span class="font-mono text-xs shrink-0">${(0, server_renderer_exports.ssrInterpolate)(a.action)}</span><span class="flex-1 min-w-0 truncate">${(0, server_renderer_exports.ssrInterpolate)(a.target)}</span><span class="text-muted text-xs shrink-0">${(0, server_renderer_exports.ssrInterpolate)(a.actorEmail)}</span></div>`);
				});
				_push(`<!--]--></div>`);
			}
			_push(`</div>`);
		};
	}
});
// app/pages/admin/audit.vue
var _sfc_setup = audit_vue_vue_type_script_setup_true_lang_default.setup;
audit_vue_vue_type_script_setup_true_lang_default.setup = (props, ctx) => {
	const ssrContext = (0, vue_exports.useSSRContext)();
	(ssrContext.modules || (ssrContext.modules = /* @__PURE__ */ new Set())).add("pages/admin/audit.vue");
	return _sfc_setup ? _sfc_setup(props, ctx) : void 0;
};
var audit_default = audit_vue_vue_type_script_setup_true_lang_default;

export { audit_default as default };
//# sourceMappingURL=audit-BstVpRL5.mjs.map
