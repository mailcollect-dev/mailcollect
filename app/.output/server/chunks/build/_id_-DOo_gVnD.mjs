import { v as vue_exports, ae as useRoute, s as server_renderer_exports, e as _sfc_main$8, ab as navigateTo } from '../virtual/entry.mjs';
import { M as MessageView_default } from './MessageView-BNTakTQc.mjs';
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
import './useMessages-Cz5lclc2.mjs';
import './useFolders-DjPl1377.mjs';
import './Skeleton-Boe6eoni.mjs';
import './Alert-BWMmgL1s.mjs';
import './EmptyState--b54MQF3.mjs';

// app/pages/messages/[id].vue?vue&type=script&setup=true&lang.ts
var _id__vue_vue_type_script_setup_true_lang_default = /*@__PURE__*/ (0, vue_exports.defineComponent)({
	__name: "[id]",
	__ssrInlineRender: true,
	setup(__props) {
		const route = useRoute();
		const id = (0, vue_exports.computed)(() => String(route.params.id ?? ""));
		async function back() {
			await navigateTo("/inbox");
		}
		return (_ctx, _push, _parent, _attrs) => {
			_push(`<div${(0, server_renderer_exports.ssrRenderAttrs)((0, vue_exports.mergeProps)({ class: "flex flex-col h-[calc(100vh-3.5rem)]" }, _attrs))}><div class="flex items-center gap-2 px-3 py-2 border-b border-default">`);
			_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
				icon: "i-lucide-arrow-left",
				size: "sm",
				color: "neutral",
				variant: "ghost",
				label: "Back",
				onClick: back
			}, null, _parent));
			_push(`<span class="text-xs text-dimmed font-mono">${(0, server_renderer_exports.ssrInterpolate)((0, vue_exports.unref)(id))}</span></div>`);
			_push((0, server_renderer_exports.ssrRenderComponent)(MessageView_default, {
				id: (0, vue_exports.unref)(id),
				onDeleted: back,
				onArchived: back,
				class: "flex-1 min-h-0"
			}, null, _parent));
			_push(`</div>`);
		};
	}
});
// app/pages/messages/[id].vue
var _sfc_setup = _id__vue_vue_type_script_setup_true_lang_default.setup;
_id__vue_vue_type_script_setup_true_lang_default.setup = (props, ctx) => {
	const ssrContext = (0, vue_exports.useSSRContext)();
	(ssrContext.modules || (ssrContext.modules = /* @__PURE__ */ new Set())).add("pages/messages/[id].vue");
	return _sfc_setup ? _sfc_setup(props, ctx) : void 0;
};
var _id__default = _id__vue_vue_type_script_setup_true_lang_default;

export { _id__default as default };
//# sourceMappingURL=_id_-DOo_gVnD.mjs.map
