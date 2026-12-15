import { v as vue_exports, u as useLocale, c as useAppConfig, t as tv, s as server_renderer_exports, P as Primitive, _ as _sfc_main$11, d as _sfc_main$13, a as ssrRenderList, e as _sfc_main$8, r as renderList } from '../virtual/entry.mjs';

// virtual:nuxt:%23build%2Fui%2Falert.ts
var virtual_nuxt__23build_2Fui_2Falert_default = {
	"slots": {
		"root": "relative overflow-hidden w-full rounded-lg p-4 flex gap-2.5",
		"wrapper": "min-w-0 flex-1 flex flex-col",
		"title": "text-sm font-medium",
		"description": "text-sm opacity-90",
		"icon": "shrink-0 size-5",
		"avatar": "shrink-0",
		"avatarSize": "2xl",
		"actions": "flex flex-wrap gap-1.5 shrink-0",
		"close": "p-0"
	},
	"variants": {
		"color": {
			"primary": "",
			"secondary": "",
			"success": "",
			"info": "",
			"warning": "",
			"error": "",
			"neutral": ""
		},
		"variant": {
			"solid": "",
			"outline": "",
			"soft": "",
			"subtle": ""
		},
		"orientation": {
			"horizontal": {
				"root": "items-center",
				"actions": "items-center"
			},
			"vertical": {
				"root": "items-start",
				"actions": "items-start mt-2.5"
			}
		},
		"title": { "true": { "description": "mt-1" } }
	},
	"compoundVariants": [
		{
			"color": "primary",
			"variant": "solid",
			"class": { "root": "bg-primary text-inverted" }
		},
		{
			"color": "secondary",
			"variant": "solid",
			"class": { "root": "bg-secondary text-inverted" }
		},
		{
			"color": "success",
			"variant": "solid",
			"class": { "root": "bg-success text-inverted" }
		},
		{
			"color": "info",
			"variant": "solid",
			"class": { "root": "bg-info text-inverted" }
		},
		{
			"color": "warning",
			"variant": "solid",
			"class": { "root": "bg-warning text-inverted" }
		},
		{
			"color": "error",
			"variant": "solid",
			"class": { "root": "bg-error text-inverted" }
		},
		{
			"color": "primary",
			"variant": "outline",
			"class": { "root": "text-primary ring ring-inset ring-primary/25" }
		},
		{
			"color": "secondary",
			"variant": "outline",
			"class": { "root": "text-secondary ring ring-inset ring-secondary/25" }
		},
		{
			"color": "success",
			"variant": "outline",
			"class": { "root": "text-success ring ring-inset ring-success/25" }
		},
		{
			"color": "info",
			"variant": "outline",
			"class": { "root": "text-info ring ring-inset ring-info/25" }
		},
		{
			"color": "warning",
			"variant": "outline",
			"class": { "root": "text-warning ring ring-inset ring-warning/25" }
		},
		{
			"color": "error",
			"variant": "outline",
			"class": { "root": "text-error ring ring-inset ring-error/25" }
		},
		{
			"color": "primary",
			"variant": "soft",
			"class": { "root": "bg-primary/10 text-primary" }
		},
		{
			"color": "secondary",
			"variant": "soft",
			"class": { "root": "bg-secondary/10 text-secondary" }
		},
		{
			"color": "success",
			"variant": "soft",
			"class": { "root": "bg-success/10 text-success" }
		},
		{
			"color": "info",
			"variant": "soft",
			"class": { "root": "bg-info/10 text-info" }
		},
		{
			"color": "warning",
			"variant": "soft",
			"class": { "root": "bg-warning/10 text-warning" }
		},
		{
			"color": "error",
			"variant": "soft",
			"class": { "root": "bg-error/10 text-error" }
		},
		{
			"color": "primary",
			"variant": "subtle",
			"class": { "root": "bg-primary/10 text-primary ring ring-inset ring-primary/25" }
		},
		{
			"color": "secondary",
			"variant": "subtle",
			"class": { "root": "bg-secondary/10 text-secondary ring ring-inset ring-secondary/25" }
		},
		{
			"color": "success",
			"variant": "subtle",
			"class": { "root": "bg-success/10 text-success ring ring-inset ring-success/25" }
		},
		{
			"color": "info",
			"variant": "subtle",
			"class": { "root": "bg-info/10 text-info ring ring-inset ring-info/25" }
		},
		{
			"color": "warning",
			"variant": "subtle",
			"class": { "root": "bg-warning/10 text-warning ring ring-inset ring-warning/25" }
		},
		{
			"color": "error",
			"variant": "subtle",
			"class": { "root": "bg-error/10 text-error ring ring-inset ring-error/25" }
		},
		{
			"color": "neutral",
			"variant": "solid",
			"class": { "root": "text-inverted bg-inverted" }
		},
		{
			"color": "neutral",
			"variant": "outline",
			"class": { "root": "text-highlighted bg-default ring ring-inset ring-default" }
		},
		{
			"color": "neutral",
			"variant": "soft",
			"class": { "root": "text-highlighted bg-elevated/50" }
		},
		{
			"color": "neutral",
			"variant": "subtle",
			"class": { "root": "text-highlighted bg-elevated/50 ring ring-inset ring-accented" }
		}
	],
	"defaultVariants": {
		"color": "primary",
		"variant": "solid"
	}
};
// ../node_modules/.pnpm/@nuxt+ui@3.3.7_@babel+parse_490ae0fdc456c36fbd5162cffe7645db/node_modules/@nuxt/ui/dist/runtime/components/Alert.vue
var _sfc_main = {
	__name: "UAlert",
	__ssrInlineRender: true,
	props: {
		as: {
			type: null,
			required: false
		},
		title: {
			type: String,
			required: false
		},
		description: {
			type: String,
			required: false
		},
		icon: {
			type: String,
			required: false
		},
		avatar: {
			type: Object,
			required: false
		},
		color: {
			type: null,
			required: false
		},
		variant: {
			type: null,
			required: false
		},
		orientation: {
			type: null,
			required: false,
			default: "vertical"
		},
		actions: {
			type: Array,
			required: false
		},
		close: {
			type: [Boolean, Object],
			required: false
		},
		closeIcon: {
			type: String,
			required: false
		},
		class: {
			type: null,
			required: false
		},
		ui: {
			type: null,
			required: false
		}
	},
	emits: ["update:open"],
	setup(__props, { emit: __emit }) {
		const props = __props;
		const emits = __emit;
		const slots = (0, vue_exports.useSlots)();
		const { t } = useLocale();
		const appConfig = useAppConfig();
		const ui = (0, vue_exports.computed)(() => tv({
			extend: tv(virtual_nuxt__23build_2Fui_2Falert_default),
			...appConfig.ui?.alert || {}
		})({
			color: props.color,
			variant: props.variant,
			orientation: props.orientation,
			title: !!props.title || !!slots.title
		}));
		return (_ctx, _push, _parent, _attrs) => {
			_push((0, server_renderer_exports.ssrRenderComponent)((0, vue_exports.unref)(Primitive), (0, vue_exports.mergeProps)({
				as: __props.as,
				"data-orientation": __props.orientation,
				class: ui.value.root({ class: [props.ui?.root, props.class] })
			}, _attrs), {
				default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
					if (_push) {
						(0, server_renderer_exports.ssrRenderSlot)(_ctx.$slots, "leading", {}, () => {
							if (__props.avatar) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$11, (0, vue_exports.mergeProps)({ size: props.ui?.avatarSize || ui.value.avatarSize() }, __props.avatar, { class: ui.value.avatar({ class: props.ui?.avatar }) }), null, _parent, _scopeId));
							else if (__props.icon) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$13, {
								name: __props.icon,
								class: ui.value.icon({ class: props.ui?.icon })
							}, null, _parent, _scopeId));
							else _push(`<!---->`);
						}, _push, _parent, _scopeId);
						_push(`<div class="${(0, server_renderer_exports.ssrRenderClass)(ui.value.wrapper({ class: props.ui?.wrapper }))}"${_scopeId}>`);
						if (__props.title || !!slots.title) {
							_push(`<div class="${(0, server_renderer_exports.ssrRenderClass)(ui.value.title({ class: props.ui?.title }))}"${_scopeId}>`);
							(0, server_renderer_exports.ssrRenderSlot)(_ctx.$slots, "title", {}, () => {
								_push(`${(0, server_renderer_exports.ssrInterpolate)(__props.title)}`);
							}, _push, _parent, _scopeId);
							_push(`</div>`);
						} else _push(`<!---->`);
						if (__props.description || !!slots.description) {
							_push(`<div class="${(0, server_renderer_exports.ssrRenderClass)(ui.value.description({ class: props.ui?.description }))}"${_scopeId}>`);
							(0, server_renderer_exports.ssrRenderSlot)(_ctx.$slots, "description", {}, () => {
								_push(`${(0, server_renderer_exports.ssrInterpolate)(__props.description)}`);
							}, _push, _parent, _scopeId);
							_push(`</div>`);
						} else _push(`<!---->`);
						if (__props.orientation === "vertical" && (__props.actions?.length || !!slots.actions)) {
							_push(`<div class="${(0, server_renderer_exports.ssrRenderClass)(ui.value.actions({ class: props.ui?.actions }))}"${_scopeId}>`);
							(0, server_renderer_exports.ssrRenderSlot)(_ctx.$slots, "actions", {}, () => {
								_push(`<!--[-->`);
								ssrRenderList(__props.actions, (action, index) => {
									_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, (0, vue_exports.mergeProps)({
										key: index,
										size: "xs"
									}, { ref_for: true }, action), null, _parent, _scopeId));
								});
								_push(`<!--]-->`);
							}, _push, _parent, _scopeId);
							_push(`</div>`);
						} else _push(`<!---->`);
						_push(`</div>`);
						if (__props.orientation === "horizontal" && (__props.actions?.length || !!slots.actions) || __props.close) {
							_push(`<div class="${(0, server_renderer_exports.ssrRenderClass)(ui.value.actions({
								class: props.ui?.actions,
								orientation: "horizontal"
							}))}"${_scopeId}>`);
							if (__props.orientation === "horizontal" && (__props.actions?.length || !!slots.actions)) (0, server_renderer_exports.ssrRenderSlot)(_ctx.$slots, "actions", {}, () => {
								_push(`<!--[-->`);
								ssrRenderList(__props.actions, (action, index) => {
									_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, (0, vue_exports.mergeProps)({
										key: index,
										size: "xs"
									}, { ref_for: true }, action), null, _parent, _scopeId));
								});
								_push(`<!--]-->`);
							}, _push, _parent, _scopeId);
							else _push(`<!---->`);
							(0, server_renderer_exports.ssrRenderSlot)(_ctx.$slots, "close", { ui: ui.value }, () => {
								if (__props.close) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, (0, vue_exports.mergeProps)({
									icon: __props.closeIcon || (0, vue_exports.unref)(appConfig).ui.icons.close,
									color: "neutral",
									variant: "link",
									"aria-label": (0, vue_exports.unref)(t)("alert.close")
								}, typeof __props.close === "object" ? __props.close : {}, {
									class: ui.value.close({ class: props.ui?.close }),
									onClick: ($event) => emits("update:open", false)
								}), null, _parent, _scopeId));
								else _push(`<!---->`);
							}, _push, _parent, _scopeId);
							_push(`</div>`);
						} else _push(`<!---->`);
					} else return [
						(0, vue_exports.renderSlot)(_ctx.$slots, "leading", {}, () => [__props.avatar ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)(_sfc_main$11, (0, vue_exports.mergeProps)({
							key: 0,
							size: props.ui?.avatarSize || ui.value.avatarSize()
						}, __props.avatar, { class: ui.value.avatar({ class: props.ui?.avatar }) }), null, 16, ["size", "class"])) : __props.icon ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)(_sfc_main$13, {
							key: 1,
							name: __props.icon,
							class: ui.value.icon({ class: props.ui?.icon })
						}, null, 8, ["name", "class"])) : (0, vue_exports.createCommentVNode)("", true)]),
						(0, vue_exports.createVNode)("div", { class: ui.value.wrapper({ class: props.ui?.wrapper }) }, [
							__props.title || !!slots.title ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)("div", {
								key: 0,
								class: ui.value.title({ class: props.ui?.title })
							}, [(0, vue_exports.renderSlot)(_ctx.$slots, "title", {}, () => [(0, vue_exports.createTextVNode)((0, vue_exports.toDisplayString)(__props.title), 1)])], 2)) : (0, vue_exports.createCommentVNode)("", true),
							__props.description || !!slots.description ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)("div", {
								key: 1,
								class: ui.value.description({ class: props.ui?.description })
							}, [(0, vue_exports.renderSlot)(_ctx.$slots, "description", {}, () => [(0, vue_exports.createTextVNode)((0, vue_exports.toDisplayString)(__props.description), 1)])], 2)) : (0, vue_exports.createCommentVNode)("", true),
							__props.orientation === "vertical" && (__props.actions?.length || !!slots.actions) ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)("div", {
								key: 2,
								class: ui.value.actions({ class: props.ui?.actions })
							}, [(0, vue_exports.renderSlot)(_ctx.$slots, "actions", {}, () => [((0, vue_exports.openBlock)(true), (0, vue_exports.createBlock)(vue_exports.Fragment, null, renderList(__props.actions, (action, index) => {
								return (0, vue_exports.openBlock)(), (0, vue_exports.createBlock)(_sfc_main$8, (0, vue_exports.mergeProps)({
									key: index,
									size: "xs"
								}, { ref_for: true }, action), null, 16);
							}), 128))])], 2)) : (0, vue_exports.createCommentVNode)("", true)
						], 2),
						__props.orientation === "horizontal" && (__props.actions?.length || !!slots.actions) || __props.close ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)("div", {
							key: 0,
							class: ui.value.actions({
								class: props.ui?.actions,
								orientation: "horizontal"
							})
						}, [__props.orientation === "horizontal" && (__props.actions?.length || !!slots.actions) ? (0, vue_exports.renderSlot)(_ctx.$slots, "actions", {}, () => [((0, vue_exports.openBlock)(true), (0, vue_exports.createBlock)(vue_exports.Fragment, null, renderList(__props.actions, (action, index) => {
							return (0, vue_exports.openBlock)(), (0, vue_exports.createBlock)(_sfc_main$8, (0, vue_exports.mergeProps)({
								key: index,
								size: "xs"
							}, { ref_for: true }, action), null, 16);
						}), 128))], void 0, 0) : (0, vue_exports.createCommentVNode)("", true), (0, vue_exports.renderSlot)(_ctx.$slots, "close", { ui: ui.value }, () => [__props.close ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)(_sfc_main$8, (0, vue_exports.mergeProps)({
							key: 0,
							icon: __props.closeIcon || (0, vue_exports.unref)(appConfig).ui.icons.close,
							color: "neutral",
							variant: "link",
							"aria-label": (0, vue_exports.unref)(t)("alert.close")
						}, typeof __props.close === "object" ? __props.close : {}, {
							class: ui.value.close({ class: props.ui?.close }),
							onClick: ($event) => emits("update:open", false)
						}), null, 16, [
							"icon",
							"aria-label",
							"class",
							"onClick"
						])) : (0, vue_exports.createCommentVNode)("", true)])], 2)) : (0, vue_exports.createCommentVNode)("", true)
					];
				}),
				_: 3
			}, _parent));
		};
	}
};
var _sfc_setup = _sfc_main.setup;
_sfc_main.setup = (props, ctx) => {
	const ssrContext = (0, vue_exports.useSSRContext)();
	(ssrContext.modules || (ssrContext.modules = /* @__PURE__ */ new Set())).add("../../node_modules/.pnpm/@nuxt+ui@3.3.7_@babel+parse_490ae0fdc456c36fbd5162cffe7645db/node_modules/@nuxt/ui/dist/runtime/components/Alert.vue");
	return _sfc_setup ? _sfc_setup(props, ctx) : void 0;
};

export { _sfc_main as _ };
//# sourceMappingURL=Alert-BWMmgL1s.mjs.map
