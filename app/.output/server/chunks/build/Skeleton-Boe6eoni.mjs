import { c as useAppConfig, v as vue_exports, t as tv, s as server_renderer_exports, P as Primitive } from '../virtual/entry.mjs';

// virtual:nuxt:%23build%2Fui%2Fskeleton.ts
var virtual_nuxt__23build_2Fui_2Fskeleton_default = { "base": "animate-pulse rounded-md bg-elevated" };
// ../node_modules/.pnpm/@nuxt+ui@3.3.7_@babel+parse_490ae0fdc456c36fbd5162cffe7645db/node_modules/@nuxt/ui/dist/runtime/components/Skeleton.vue
var _sfc_main = {
	__name: "USkeleton",
	__ssrInlineRender: true,
	props: {
		as: {
			type: null,
			required: false
		},
		class: {
			type: null,
			required: false
		}
	},
	setup(__props) {
		const props = __props;
		const appConfig = useAppConfig();
		const ui = (0, vue_exports.computed)(() => tv({
			extend: tv(virtual_nuxt__23build_2Fui_2Fskeleton_default),
			...appConfig.ui?.skeleton || {}
		}));
		return (_ctx, _push, _parent, _attrs) => {
			_push((0, server_renderer_exports.ssrRenderComponent)((0, vue_exports.unref)(Primitive), (0, vue_exports.mergeProps)({
				as: __props.as,
				"aria-busy": "true",
				"aria-label": "loading",
				"aria-live": "polite",
				role: "alert",
				class: ui.value({ class: props.class })
			}, _attrs), {
				default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
					if (_push) (0, server_renderer_exports.ssrRenderSlot)(_ctx.$slots, "default", {}, null, _push, _parent, _scopeId);
					else return [(0, vue_exports.renderSlot)(_ctx.$slots, "default")];
				}),
				_: 3
			}, _parent));
		};
	}
};
var _sfc_setup = _sfc_main.setup;
_sfc_main.setup = (props, ctx) => {
	const ssrContext = (0, vue_exports.useSSRContext)();
	(ssrContext.modules || (ssrContext.modules = /* @__PURE__ */ new Set())).add("../../node_modules/.pnpm/@nuxt+ui@3.3.7_@babel+parse_490ae0fdc456c36fbd5162cffe7645db/node_modules/@nuxt/ui/dist/runtime/components/Skeleton.vue");
	return _sfc_setup ? _sfc_setup(props, ctx) : void 0;
};

export { _sfc_main as _ };
//# sourceMappingURL=Skeleton-Boe6eoni.mjs.map
