import { v as vue_exports, ag as useState, s as server_renderer_exports, ai as ssrRenderNuxtLink, aj as NuxtLink, a as ssrRenderList, r as renderList } from '../virtual/entry.mjs';
import { _ as _sfc_main } from './Modal-BX0fuPCi.mjs';
import { a6 as SHORTCUT_DEFS } from '../_/nitro.mjs';

// app/components/ShortcutsOverlay.vue?vue&type=script&setup=true&lang.ts
var ShortcutsOverlay_vue_vue_type_script_setup_true_lang_default = /*@__PURE__*/ (0, vue_exports.defineComponent)({
	__name: "ShortcutsOverlay",
	__ssrInlineRender: true,
	setup(__props) {
		const open = useState("shortcuts-open", () => false);
		return (_ctx, _push, _parent, _attrs) => {
			_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main, (0, vue_exports.mergeProps)({
				open: (0, vue_exports.unref)(open),
				"onUpdate:open": ($event) => (0, vue_exports.isRef)(open) ? open.value = $event : null,
				title: "Keyboard shortcuts"
			}, _attrs), {
				body: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
					if (_push) {
						_push(`<p class="text-sm text-muted mb-3"${_scopeId}> Shortcuts work on the inbox when no input is focused. Disable them in `);
						_push(ssrRenderNuxtLink(NuxtLink, {
							to: "/settings",
							class: "text-primary underline"
						}, {
							default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
								if (_push) _push(`Settings → Shortcuts`);
								else return [(0, vue_exports.createTextVNode)("Settings → Shortcuts")];
							}),
							_: 1
						}, _parent, _scopeId));
						_push(`. </p><div class="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2"${_scopeId}><!--[-->`);
						ssrRenderList((0, vue_exports.unref)(SHORTCUT_DEFS), (s) => {
							_push(`<div class="flex items-center justify-between gap-3 text-sm"${_scopeId}><span class="text-muted"${_scopeId}>${(0, server_renderer_exports.ssrInterpolate)(s.label)}</span><!--[-->`);
							ssrRenderList(s.keys.split(" "), (k) => {
								_push(`<kbd class="px-1.5 py-0.5 rounded border border-default bg-elevated font-mono text-xs"${_scopeId}>${(0, server_renderer_exports.ssrInterpolate)(k)}</kbd>`);
							});
							_push(`<!--]--></div>`);
						});
						_push(`<!--]--></div>`);
					} else return [(0, vue_exports.createVNode)("p", { class: "text-sm text-muted mb-3" }, [
						(0, vue_exports.createTextVNode)(" Shortcuts work on the inbox when no input is focused. Disable them in "),
						(0, vue_exports.createVNode)(NuxtLink, {
							to: "/settings",
							class: "text-primary underline"
						}, {
							default: (0, vue_exports.withCtx)(() => [(0, vue_exports.createTextVNode)("Settings → Shortcuts")]),
							_: 1
						}),
						(0, vue_exports.createTextVNode)(". ")
					]), (0, vue_exports.createVNode)("div", { class: "grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2" }, [((0, vue_exports.openBlock)(true), (0, vue_exports.createBlock)(vue_exports.Fragment, null, renderList((0, vue_exports.unref)(SHORTCUT_DEFS), (s) => {
						return (0, vue_exports.openBlock)(), (0, vue_exports.createBlock)("div", {
							key: s.id,
							class: "flex items-center justify-between gap-3 text-sm"
						}, [(0, vue_exports.createVNode)("span", { class: "text-muted" }, (0, vue_exports.toDisplayString)(s.label), 1), ((0, vue_exports.openBlock)(true), (0, vue_exports.createBlock)(vue_exports.Fragment, null, renderList(s.keys.split(" "), (k) => {
							return (0, vue_exports.openBlock)(), (0, vue_exports.createBlock)("kbd", {
								key: k,
								class: "px-1.5 py-0.5 rounded border border-default bg-elevated font-mono text-xs"
							}, (0, vue_exports.toDisplayString)(k), 1);
						}), 128))]);
					}), 128))])];
				}),
				_: 1
			}, _parent));
		};
	}
});
// app/components/ShortcutsOverlay.vue
var _sfc_setup = ShortcutsOverlay_vue_vue_type_script_setup_true_lang_default.setup;
ShortcutsOverlay_vue_vue_type_script_setup_true_lang_default.setup = (props, ctx) => {
	const ssrContext = (0, vue_exports.useSSRContext)();
	(ssrContext.modules || (ssrContext.modules = /* @__PURE__ */ new Set())).add("components/ShortcutsOverlay.vue");
	return _sfc_setup ? _sfc_setup(props, ctx) : void 0;
};
var ShortcutsOverlay_default = Object.assign(ShortcutsOverlay_vue_vue_type_script_setup_true_lang_default, { __name: "ShortcutsOverlay" });

export { ShortcutsOverlay_default as S };
//# sourceMappingURL=ShortcutsOverlay-BVeGps-P.mjs.map
