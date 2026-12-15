import { v as vue_exports, s as server_renderer_exports, d as _sfc_main$13 } from '../virtual/entry.mjs';

// app/components/EmptyState.vue?vue&type=script&setup=true&lang.ts
var EmptyState_vue_vue_type_script_setup_true_lang_default = /*@__PURE__*/ (0, vue_exports.defineComponent)({
	__name: "EmptyState",
	__ssrInlineRender: true,
	props: {
		icon: { default: "i-lucide-inbox" },
		title: {},
		description: {}
	},
	setup(__props) {
		return (_ctx, _push, _parent, _attrs) => {
			_push(`<div${(0, server_renderer_exports.ssrRenderAttrs)((0, vue_exports.mergeProps)({ class: "flex flex-col items-center justify-center text-center gap-2 px-6 py-10" }, _attrs))}>`);
			_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$13, {
				name: __props.icon,
				class: "size-10 text-dimmed"
			}, null, _parent));
			if (__props.title) _push(`<div class="text-sm font-semibold text-default">${(0, server_renderer_exports.ssrInterpolate)(__props.title)}</div>`);
			else _push(`<!---->`);
			if (__props.description) _push(`<div class="text-xs text-muted max-w-sm">${(0, server_renderer_exports.ssrInterpolate)(__props.description)}</div>`);
			else _push(`<!---->`);
			if (_ctx.$slots.actions) {
				_push(`<div class="mt-2 flex items-center gap-2">`);
				(0, server_renderer_exports.ssrRenderSlot)(_ctx.$slots, "actions", {}, null, _push, _parent);
				_push(`</div>`);
			} else _push(`<!---->`);
			_push(`</div>`);
		};
	}
});
// app/components/EmptyState.vue
var _sfc_setup = EmptyState_vue_vue_type_script_setup_true_lang_default.setup;
EmptyState_vue_vue_type_script_setup_true_lang_default.setup = (props, ctx) => {
	const ssrContext = (0, vue_exports.useSSRContext)();
	(ssrContext.modules || (ssrContext.modules = /* @__PURE__ */ new Set())).add("components/EmptyState.vue");
	return _sfc_setup ? _sfc_setup(props, ctx) : void 0;
};
var EmptyState_default = Object.assign(EmptyState_vue_vue_type_script_setup_true_lang_default, { __name: "EmptyState" });

export { EmptyState_default as E };
//# sourceMappingURL=EmptyState--b54MQF3.mjs.map
