import { v as vue_exports, u as useLocale, c as useAppConfig, C as useForwardPropsEmits, D as reactivePick, E as usePortal, t as tv, s as server_renderer_exports, V as VisuallyHidden_default, e as _sfc_main$8 } from '../virtual/entry.mjs';
import { c as DialogRoot_default, d as DialogTrigger_default, e as DialogPortal_default, g as DialogOverlay_default, i as DialogContent_default, j as DialogTitle_default, k as DialogDescription_default, l as DialogClose_default } from './Modal-BX0fuPCi.mjs';

// virtual:nuxt:%23build%2Fui%2Fslideover.ts
var virtual_nuxt__23build_2Fui_2Fslideover_default = {
	"slots": {
		"overlay": "fixed inset-0 bg-elevated/75",
		"content": "fixed bg-default divide-y divide-default sm:ring ring-default sm:shadow-lg flex flex-col focus:outline-none",
		"header": "flex items-center gap-1.5 p-4 sm:px-6 min-h-16",
		"wrapper": "",
		"body": "flex-1 overflow-y-auto p-4 sm:p-6",
		"footer": "flex items-center gap-1.5 p-4 sm:px-6",
		"title": "text-highlighted font-semibold",
		"description": "mt-1 text-muted text-sm",
		"close": "absolute top-4 end-4"
	},
	"variants": {
		"side": {
			"top": { "content": "inset-x-0 top-0 max-h-full" },
			"right": { "content": "right-0 inset-y-0 w-full max-w-md" },
			"bottom": { "content": "inset-x-0 bottom-0 max-h-full" },
			"left": { "content": "left-0 inset-y-0 w-full max-w-md" }
		},
		"transition": { "true": { "overlay": "data-[state=open]:animate-[fade-in_200ms_ease-out] data-[state=closed]:animate-[fade-out_200ms_ease-in]" } }
	},
	"compoundVariants": [
		{
			"transition": true,
			"side": "top",
			"class": { "content": "data-[state=open]:animate-[slide-in-from-top_200ms_ease-in-out] data-[state=closed]:animate-[slide-out-to-top_200ms_ease-in-out]" }
		},
		{
			"transition": true,
			"side": "right",
			"class": { "content": "data-[state=open]:animate-[slide-in-from-right_200ms_ease-in-out] data-[state=closed]:animate-[slide-out-to-right_200ms_ease-in-out]" }
		},
		{
			"transition": true,
			"side": "bottom",
			"class": { "content": "data-[state=open]:animate-[slide-in-from-bottom_200ms_ease-in-out] data-[state=closed]:animate-[slide-out-to-bottom_200ms_ease-in-out]" }
		},
		{
			"transition": true,
			"side": "left",
			"class": { "content": "data-[state=open]:animate-[slide-in-from-left_200ms_ease-in-out] data-[state=closed]:animate-[slide-out-to-left_200ms_ease-in-out]" }
		}
	]
};
// ../node_modules/.pnpm/@nuxt+ui@3.3.7_@babel+parse_490ae0fdc456c36fbd5162cffe7645db/node_modules/@nuxt/ui/dist/runtime/components/Slideover.vue
var _sfc_main = {
	__name: "USlideover",
	__ssrInlineRender: true,
	props: {
		title: {
			type: String,
			required: false
		},
		description: {
			type: String,
			required: false
		},
		content: {
			type: Object,
			required: false
		},
		overlay: {
			type: Boolean,
			required: false,
			default: true
		},
		transition: {
			type: Boolean,
			required: false,
			default: true
		},
		side: {
			type: null,
			required: false,
			default: "right"
		},
		portal: {
			type: [Boolean, String],
			required: false,
			skipCheck: true,
			default: true
		},
		close: {
			type: [Boolean, Object],
			required: false,
			default: true
		},
		closeIcon: {
			type: String,
			required: false
		},
		dismissible: {
			type: Boolean,
			required: false,
			default: true
		},
		class: {
			type: null,
			required: false
		},
		ui: {
			type: null,
			required: false
		},
		open: {
			type: Boolean,
			required: false
		},
		defaultOpen: {
			type: Boolean,
			required: false
		},
		modal: {
			type: Boolean,
			required: false,
			default: true
		}
	},
	emits: [
		"after:leave",
		"after:enter",
		"close:prevent",
		"update:open"
	],
	setup(__props, { emit: __emit }) {
		const props = __props;
		const emits = __emit;
		const slots = (0, vue_exports.useSlots)();
		const { t } = useLocale();
		const appConfig = useAppConfig();
		const rootProps = useForwardPropsEmits(reactivePick(props, "open", "defaultOpen", "modal"), emits);
		const portalProps = usePortal((0, vue_exports.toRef)(() => props.portal));
		const contentProps = (0, vue_exports.toRef)(() => props.content);
		const contentEvents = (0, vue_exports.computed)(() => {
			const defaultEvents = { closeAutoFocus: (e) => e.preventDefault() };
			if (!props.dismissible) return [
				"pointerDownOutside",
				"interactOutside",
				"escapeKeyDown"
			].reduce((acc, curr) => {
				acc[curr] = (e) => {
					e.preventDefault();
					emits("close:prevent");
				};
				return acc;
			}, defaultEvents);
			return defaultEvents;
		});
		const ui = (0, vue_exports.computed)(() => tv({
			extend: tv(virtual_nuxt__23build_2Fui_2Fslideover_default),
			...appConfig.ui?.slideover || {}
		})({
			transition: props.transition,
			side: props.side
		}));
		return (_ctx, _push, _parent, _attrs) => {
			_push((0, server_renderer_exports.ssrRenderComponent)((0, vue_exports.unref)(DialogRoot_default), (0, vue_exports.mergeProps)((0, vue_exports.unref)(rootProps), _attrs), {
				default: (0, vue_exports.withCtx)(({ open, close }, _push, _parent, _scopeId) => {
					if (_push) {
						if (!!slots.default) _push((0, server_renderer_exports.ssrRenderComponent)((0, vue_exports.unref)(DialogTrigger_default), {
							"as-child": "",
							class: props.class
						}, {
							default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
								if (_push) (0, server_renderer_exports.ssrRenderSlot)(_ctx.$slots, "default", { open }, null, _push, _parent, _scopeId);
								else return [(0, vue_exports.renderSlot)(_ctx.$slots, "default", { open })];
							}),
							_: 2
						}, _parent, _scopeId));
						else _push(`<!---->`);
						_push((0, server_renderer_exports.ssrRenderComponent)((0, vue_exports.unref)(DialogPortal_default), (0, vue_exports.unref)(portalProps), {
							default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
								if (_push) {
									if (__props.overlay) _push((0, server_renderer_exports.ssrRenderComponent)((0, vue_exports.unref)(DialogOverlay_default), { class: ui.value.overlay({ class: props.ui?.overlay }) }, null, _parent, _scopeId));
									else _push(`<!---->`);
									_push((0, server_renderer_exports.ssrRenderComponent)((0, vue_exports.unref)(DialogContent_default), (0, vue_exports.mergeProps)({
										"data-side": __props.side,
										class: ui.value.content({ class: [!slots.default && props.class, props.ui?.content] })
									}, contentProps.value, {
										onAfterEnter: ($event) => emits("after:enter"),
										onAfterLeave: ($event) => emits("after:leave")
									}, (0, vue_exports.toHandlers)(contentEvents.value)), {
										default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
											if (_push) {
												if (!!slots.content && (__props.title || !!slots.title || __props.description || !!slots.description)) _push((0, server_renderer_exports.ssrRenderComponent)((0, vue_exports.unref)(VisuallyHidden_default), null, {
													default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
														if (_push) {
															if (__props.title || !!slots.title) _push((0, server_renderer_exports.ssrRenderComponent)((0, vue_exports.unref)(DialogTitle_default), null, {
																default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
																	if (_push) (0, server_renderer_exports.ssrRenderSlot)(_ctx.$slots, "title", {}, () => {
																		_push(`${(0, server_renderer_exports.ssrInterpolate)(__props.title)}`);
																	}, _push, _parent, _scopeId);
																	else return [(0, vue_exports.renderSlot)(_ctx.$slots, "title", {}, () => [(0, vue_exports.createTextVNode)((0, vue_exports.toDisplayString)(__props.title), 1)])];
																}),
																_: 2
															}, _parent, _scopeId));
															else _push(`<!---->`);
															if (__props.description || !!slots.description) _push((0, server_renderer_exports.ssrRenderComponent)((0, vue_exports.unref)(DialogDescription_default), null, {
																default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
																	if (_push) (0, server_renderer_exports.ssrRenderSlot)(_ctx.$slots, "description", {}, () => {
																		_push(`${(0, server_renderer_exports.ssrInterpolate)(__props.description)}`);
																	}, _push, _parent, _scopeId);
																	else return [(0, vue_exports.renderSlot)(_ctx.$slots, "description", {}, () => [(0, vue_exports.createTextVNode)((0, vue_exports.toDisplayString)(__props.description), 1)])];
																}),
																_: 2
															}, _parent, _scopeId));
															else _push(`<!---->`);
														} else return [__props.title || !!slots.title ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)((0, vue_exports.unref)(DialogTitle_default), { key: 0 }, {
															default: (0, vue_exports.withCtx)(() => [(0, vue_exports.renderSlot)(_ctx.$slots, "title", {}, () => [(0, vue_exports.createTextVNode)((0, vue_exports.toDisplayString)(__props.title), 1)])]),
															_: 3
														})) : (0, vue_exports.createCommentVNode)("", true), __props.description || !!slots.description ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)((0, vue_exports.unref)(DialogDescription_default), { key: 1 }, {
															default: (0, vue_exports.withCtx)(() => [(0, vue_exports.renderSlot)(_ctx.$slots, "description", {}, () => [(0, vue_exports.createTextVNode)((0, vue_exports.toDisplayString)(__props.description), 1)])]),
															_: 3
														})) : (0, vue_exports.createCommentVNode)("", true)];
													}),
													_: 2
												}, _parent, _scopeId));
												else _push(`<!---->`);
												(0, server_renderer_exports.ssrRenderSlot)(_ctx.$slots, "content", { close }, () => {
													if (!!slots.header || __props.title || !!slots.title || __props.description || !!slots.description || props.close || !!slots.close) {
														_push(`<div class="${(0, server_renderer_exports.ssrRenderClass)(ui.value.header({ class: props.ui?.header }))}"${_scopeId}>`);
														(0, server_renderer_exports.ssrRenderSlot)(_ctx.$slots, "header", { close }, () => {
															_push(`<div class="${(0, server_renderer_exports.ssrRenderClass)(ui.value.wrapper({ class: props.ui?.wrapper }))}"${_scopeId}>`);
															if (__props.title || !!slots.title) _push((0, server_renderer_exports.ssrRenderComponent)((0, vue_exports.unref)(DialogTitle_default), { class: ui.value.title({ class: props.ui?.title }) }, {
																default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
																	if (_push) (0, server_renderer_exports.ssrRenderSlot)(_ctx.$slots, "title", {}, () => {
																		_push(`${(0, server_renderer_exports.ssrInterpolate)(__props.title)}`);
																	}, _push, _parent, _scopeId);
																	else return [(0, vue_exports.renderSlot)(_ctx.$slots, "title", {}, () => [(0, vue_exports.createTextVNode)((0, vue_exports.toDisplayString)(__props.title), 1)])];
																}),
																_: 2
															}, _parent, _scopeId));
															else _push(`<!---->`);
															if (__props.description || !!slots.description) _push((0, server_renderer_exports.ssrRenderComponent)((0, vue_exports.unref)(DialogDescription_default), { class: ui.value.description({ class: props.ui?.description }) }, {
																default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
																	if (_push) (0, server_renderer_exports.ssrRenderSlot)(_ctx.$slots, "description", {}, () => {
																		_push(`${(0, server_renderer_exports.ssrInterpolate)(__props.description)}`);
																	}, _push, _parent, _scopeId);
																	else return [(0, vue_exports.renderSlot)(_ctx.$slots, "description", {}, () => [(0, vue_exports.createTextVNode)((0, vue_exports.toDisplayString)(__props.description), 1)])];
																}),
																_: 2
															}, _parent, _scopeId));
															else _push(`<!---->`);
															_push(`</div>`);
															(0, server_renderer_exports.ssrRenderSlot)(_ctx.$slots, "actions", {}, null, _push, _parent, _scopeId);
															if (props.close || !!slots.close) _push((0, server_renderer_exports.ssrRenderComponent)((0, vue_exports.unref)(DialogClose_default), { "as-child": "" }, {
																default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
																	if (_push) (0, server_renderer_exports.ssrRenderSlot)(_ctx.$slots, "close", {
																		close,
																		ui: ui.value
																	}, () => {
																		if (props.close) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, (0, vue_exports.mergeProps)({
																			icon: __props.closeIcon || (0, vue_exports.unref)(appConfig).ui.icons.close,
																			color: "neutral",
																			variant: "ghost",
																			"aria-label": (0, vue_exports.unref)(t)("slideover.close")
																		}, typeof props.close === "object" ? props.close : {}, { class: ui.value.close({ class: props.ui?.close }) }), null, _parent, _scopeId));
																		else _push(`<!---->`);
																	}, _push, _parent, _scopeId);
																	else return [(0, vue_exports.renderSlot)(_ctx.$slots, "close", {
																		close,
																		ui: ui.value
																	}, () => [props.close ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)(_sfc_main$8, (0, vue_exports.mergeProps)({
																		key: 0,
																		icon: __props.closeIcon || (0, vue_exports.unref)(appConfig).ui.icons.close,
																		color: "neutral",
																		variant: "ghost",
																		"aria-label": (0, vue_exports.unref)(t)("slideover.close")
																	}, typeof props.close === "object" ? props.close : {}, { class: ui.value.close({ class: props.ui?.close }) }), null, 16, [
																		"icon",
																		"aria-label",
																		"class"
																	])) : (0, vue_exports.createCommentVNode)("", true)])];
																}),
																_: 2
															}, _parent, _scopeId));
															else _push(`<!---->`);
														}, _push, _parent, _scopeId);
														_push(`</div>`);
													} else _push(`<!---->`);
													_push(`<div class="${(0, server_renderer_exports.ssrRenderClass)(ui.value.body({ class: props.ui?.body }))}"${_scopeId}>`);
													(0, server_renderer_exports.ssrRenderSlot)(_ctx.$slots, "body", { close }, null, _push, _parent, _scopeId);
													_push(`</div>`);
													if (!!slots.footer) {
														_push(`<div class="${(0, server_renderer_exports.ssrRenderClass)(ui.value.footer({ class: props.ui?.footer }))}"${_scopeId}>`);
														(0, server_renderer_exports.ssrRenderSlot)(_ctx.$slots, "footer", { close }, null, _push, _parent, _scopeId);
														_push(`</div>`);
													} else _push(`<!---->`);
												}, _push, _parent, _scopeId);
											} else return [!!slots.content && (__props.title || !!slots.title || __props.description || !!slots.description) ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)((0, vue_exports.unref)(VisuallyHidden_default), { key: 0 }, {
												default: (0, vue_exports.withCtx)(() => [__props.title || !!slots.title ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)((0, vue_exports.unref)(DialogTitle_default), { key: 0 }, {
													default: (0, vue_exports.withCtx)(() => [(0, vue_exports.renderSlot)(_ctx.$slots, "title", {}, () => [(0, vue_exports.createTextVNode)((0, vue_exports.toDisplayString)(__props.title), 1)])]),
													_: 3
												})) : (0, vue_exports.createCommentVNode)("", true), __props.description || !!slots.description ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)((0, vue_exports.unref)(DialogDescription_default), { key: 1 }, {
													default: (0, vue_exports.withCtx)(() => [(0, vue_exports.renderSlot)(_ctx.$slots, "description", {}, () => [(0, vue_exports.createTextVNode)((0, vue_exports.toDisplayString)(__props.description), 1)])]),
													_: 3
												})) : (0, vue_exports.createCommentVNode)("", true)]),
												_: 3
											})) : (0, vue_exports.createCommentVNode)("", true), (0, vue_exports.renderSlot)(_ctx.$slots, "content", { close }, () => [
												!!slots.header || __props.title || !!slots.title || __props.description || !!slots.description || props.close || !!slots.close ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)("div", {
													key: 0,
													class: ui.value.header({ class: props.ui?.header })
												}, [(0, vue_exports.renderSlot)(_ctx.$slots, "header", { close }, () => [
													(0, vue_exports.createVNode)("div", { class: ui.value.wrapper({ class: props.ui?.wrapper }) }, [__props.title || !!slots.title ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)((0, vue_exports.unref)(DialogTitle_default), {
														key: 0,
														class: ui.value.title({ class: props.ui?.title })
													}, {
														default: (0, vue_exports.withCtx)(() => [(0, vue_exports.renderSlot)(_ctx.$slots, "title", {}, () => [(0, vue_exports.createTextVNode)((0, vue_exports.toDisplayString)(__props.title), 1)])]),
														_: 3
													}, 8, ["class"])) : (0, vue_exports.createCommentVNode)("", true), __props.description || !!slots.description ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)((0, vue_exports.unref)(DialogDescription_default), {
														key: 1,
														class: ui.value.description({ class: props.ui?.description })
													}, {
														default: (0, vue_exports.withCtx)(() => [(0, vue_exports.renderSlot)(_ctx.$slots, "description", {}, () => [(0, vue_exports.createTextVNode)((0, vue_exports.toDisplayString)(__props.description), 1)])]),
														_: 3
													}, 8, ["class"])) : (0, vue_exports.createCommentVNode)("", true)], 2),
													(0, vue_exports.renderSlot)(_ctx.$slots, "actions"),
													props.close || !!slots.close ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)((0, vue_exports.unref)(DialogClose_default), {
														key: 0,
														"as-child": ""
													}, {
														default: (0, vue_exports.withCtx)(() => [(0, vue_exports.renderSlot)(_ctx.$slots, "close", {
															close,
															ui: ui.value
														}, () => [props.close ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)(_sfc_main$8, (0, vue_exports.mergeProps)({
															key: 0,
															icon: __props.closeIcon || (0, vue_exports.unref)(appConfig).ui.icons.close,
															color: "neutral",
															variant: "ghost",
															"aria-label": (0, vue_exports.unref)(t)("slideover.close")
														}, typeof props.close === "object" ? props.close : {}, { class: ui.value.close({ class: props.ui?.close }) }), null, 16, [
															"icon",
															"aria-label",
															"class"
														])) : (0, vue_exports.createCommentVNode)("", true)])]),
														_: 2
													}, 1024)) : (0, vue_exports.createCommentVNode)("", true)
												])], 2)) : (0, vue_exports.createCommentVNode)("", true),
												(0, vue_exports.createVNode)("div", { class: ui.value.body({ class: props.ui?.body }) }, [(0, vue_exports.renderSlot)(_ctx.$slots, "body", { close })], 2),
												!!slots.footer ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)("div", {
													key: 1,
													class: ui.value.footer({ class: props.ui?.footer })
												}, [(0, vue_exports.renderSlot)(_ctx.$slots, "footer", { close })], 2)) : (0, vue_exports.createCommentVNode)("", true)
											])];
										}),
										_: 2
									}, _parent, _scopeId));
								} else return [__props.overlay ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)((0, vue_exports.unref)(DialogOverlay_default), {
									key: 0,
									class: ui.value.overlay({ class: props.ui?.overlay })
								}, null, 8, ["class"])) : (0, vue_exports.createCommentVNode)("", true), (0, vue_exports.createVNode)((0, vue_exports.unref)(DialogContent_default), (0, vue_exports.mergeProps)({
									"data-side": __props.side,
									class: ui.value.content({ class: [!slots.default && props.class, props.ui?.content] })
								}, contentProps.value, {
									onAfterEnter: ($event) => emits("after:enter"),
									onAfterLeave: ($event) => emits("after:leave")
								}, (0, vue_exports.toHandlers)(contentEvents.value)), {
									default: (0, vue_exports.withCtx)(() => [!!slots.content && (__props.title || !!slots.title || __props.description || !!slots.description) ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)((0, vue_exports.unref)(VisuallyHidden_default), { key: 0 }, {
										default: (0, vue_exports.withCtx)(() => [__props.title || !!slots.title ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)((0, vue_exports.unref)(DialogTitle_default), { key: 0 }, {
											default: (0, vue_exports.withCtx)(() => [(0, vue_exports.renderSlot)(_ctx.$slots, "title", {}, () => [(0, vue_exports.createTextVNode)((0, vue_exports.toDisplayString)(__props.title), 1)])]),
											_: 3
										})) : (0, vue_exports.createCommentVNode)("", true), __props.description || !!slots.description ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)((0, vue_exports.unref)(DialogDescription_default), { key: 1 }, {
											default: (0, vue_exports.withCtx)(() => [(0, vue_exports.renderSlot)(_ctx.$slots, "description", {}, () => [(0, vue_exports.createTextVNode)((0, vue_exports.toDisplayString)(__props.description), 1)])]),
											_: 3
										})) : (0, vue_exports.createCommentVNode)("", true)]),
										_: 3
									})) : (0, vue_exports.createCommentVNode)("", true), (0, vue_exports.renderSlot)(_ctx.$slots, "content", { close }, () => [
										!!slots.header || __props.title || !!slots.title || __props.description || !!slots.description || props.close || !!slots.close ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)("div", {
											key: 0,
											class: ui.value.header({ class: props.ui?.header })
										}, [(0, vue_exports.renderSlot)(_ctx.$slots, "header", { close }, () => [
											(0, vue_exports.createVNode)("div", { class: ui.value.wrapper({ class: props.ui?.wrapper }) }, [__props.title || !!slots.title ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)((0, vue_exports.unref)(DialogTitle_default), {
												key: 0,
												class: ui.value.title({ class: props.ui?.title })
											}, {
												default: (0, vue_exports.withCtx)(() => [(0, vue_exports.renderSlot)(_ctx.$slots, "title", {}, () => [(0, vue_exports.createTextVNode)((0, vue_exports.toDisplayString)(__props.title), 1)])]),
												_: 3
											}, 8, ["class"])) : (0, vue_exports.createCommentVNode)("", true), __props.description || !!slots.description ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)((0, vue_exports.unref)(DialogDescription_default), {
												key: 1,
												class: ui.value.description({ class: props.ui?.description })
											}, {
												default: (0, vue_exports.withCtx)(() => [(0, vue_exports.renderSlot)(_ctx.$slots, "description", {}, () => [(0, vue_exports.createTextVNode)((0, vue_exports.toDisplayString)(__props.description), 1)])]),
												_: 3
											}, 8, ["class"])) : (0, vue_exports.createCommentVNode)("", true)], 2),
											(0, vue_exports.renderSlot)(_ctx.$slots, "actions"),
											props.close || !!slots.close ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)((0, vue_exports.unref)(DialogClose_default), {
												key: 0,
												"as-child": ""
											}, {
												default: (0, vue_exports.withCtx)(() => [(0, vue_exports.renderSlot)(_ctx.$slots, "close", {
													close,
													ui: ui.value
												}, () => [props.close ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)(_sfc_main$8, (0, vue_exports.mergeProps)({
													key: 0,
													icon: __props.closeIcon || (0, vue_exports.unref)(appConfig).ui.icons.close,
													color: "neutral",
													variant: "ghost",
													"aria-label": (0, vue_exports.unref)(t)("slideover.close")
												}, typeof props.close === "object" ? props.close : {}, { class: ui.value.close({ class: props.ui?.close }) }), null, 16, [
													"icon",
													"aria-label",
													"class"
												])) : (0, vue_exports.createCommentVNode)("", true)])]),
												_: 2
											}, 1024)) : (0, vue_exports.createCommentVNode)("", true)
										])], 2)) : (0, vue_exports.createCommentVNode)("", true),
										(0, vue_exports.createVNode)("div", { class: ui.value.body({ class: props.ui?.body }) }, [(0, vue_exports.renderSlot)(_ctx.$slots, "body", { close })], 2),
										!!slots.footer ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)("div", {
											key: 1,
											class: ui.value.footer({ class: props.ui?.footer })
										}, [(0, vue_exports.renderSlot)(_ctx.$slots, "footer", { close })], 2)) : (0, vue_exports.createCommentVNode)("", true)
									])]),
									_: 2
								}, 1040, [
									"data-side",
									"class",
									"onAfterEnter",
									"onAfterLeave"
								])];
							}),
							_: 2
						}, _parent, _scopeId));
					} else return [!!slots.default ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)((0, vue_exports.unref)(DialogTrigger_default), {
						key: 0,
						"as-child": "",
						class: props.class
					}, {
						default: (0, vue_exports.withCtx)(() => [(0, vue_exports.renderSlot)(_ctx.$slots, "default", { open })]),
						_: 2
					}, 1032, ["class"])) : (0, vue_exports.createCommentVNode)("", true), (0, vue_exports.createVNode)((0, vue_exports.unref)(DialogPortal_default), (0, vue_exports.unref)(portalProps), {
						default: (0, vue_exports.withCtx)(() => [__props.overlay ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)((0, vue_exports.unref)(DialogOverlay_default), {
							key: 0,
							class: ui.value.overlay({ class: props.ui?.overlay })
						}, null, 8, ["class"])) : (0, vue_exports.createCommentVNode)("", true), (0, vue_exports.createVNode)((0, vue_exports.unref)(DialogContent_default), (0, vue_exports.mergeProps)({
							"data-side": __props.side,
							class: ui.value.content({ class: [!slots.default && props.class, props.ui?.content] })
						}, contentProps.value, {
							onAfterEnter: ($event) => emits("after:enter"),
							onAfterLeave: ($event) => emits("after:leave")
						}, (0, vue_exports.toHandlers)(contentEvents.value)), {
							default: (0, vue_exports.withCtx)(() => [!!slots.content && (__props.title || !!slots.title || __props.description || !!slots.description) ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)((0, vue_exports.unref)(VisuallyHidden_default), { key: 0 }, {
								default: (0, vue_exports.withCtx)(() => [__props.title || !!slots.title ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)((0, vue_exports.unref)(DialogTitle_default), { key: 0 }, {
									default: (0, vue_exports.withCtx)(() => [(0, vue_exports.renderSlot)(_ctx.$slots, "title", {}, () => [(0, vue_exports.createTextVNode)((0, vue_exports.toDisplayString)(__props.title), 1)])]),
									_: 3
								})) : (0, vue_exports.createCommentVNode)("", true), __props.description || !!slots.description ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)((0, vue_exports.unref)(DialogDescription_default), { key: 1 }, {
									default: (0, vue_exports.withCtx)(() => [(0, vue_exports.renderSlot)(_ctx.$slots, "description", {}, () => [(0, vue_exports.createTextVNode)((0, vue_exports.toDisplayString)(__props.description), 1)])]),
									_: 3
								})) : (0, vue_exports.createCommentVNode)("", true)]),
								_: 3
							})) : (0, vue_exports.createCommentVNode)("", true), (0, vue_exports.renderSlot)(_ctx.$slots, "content", { close }, () => [
								!!slots.header || __props.title || !!slots.title || __props.description || !!slots.description || props.close || !!slots.close ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)("div", {
									key: 0,
									class: ui.value.header({ class: props.ui?.header })
								}, [(0, vue_exports.renderSlot)(_ctx.$slots, "header", { close }, () => [
									(0, vue_exports.createVNode)("div", { class: ui.value.wrapper({ class: props.ui?.wrapper }) }, [__props.title || !!slots.title ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)((0, vue_exports.unref)(DialogTitle_default), {
										key: 0,
										class: ui.value.title({ class: props.ui?.title })
									}, {
										default: (0, vue_exports.withCtx)(() => [(0, vue_exports.renderSlot)(_ctx.$slots, "title", {}, () => [(0, vue_exports.createTextVNode)((0, vue_exports.toDisplayString)(__props.title), 1)])]),
										_: 3
									}, 8, ["class"])) : (0, vue_exports.createCommentVNode)("", true), __props.description || !!slots.description ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)((0, vue_exports.unref)(DialogDescription_default), {
										key: 1,
										class: ui.value.description({ class: props.ui?.description })
									}, {
										default: (0, vue_exports.withCtx)(() => [(0, vue_exports.renderSlot)(_ctx.$slots, "description", {}, () => [(0, vue_exports.createTextVNode)((0, vue_exports.toDisplayString)(__props.description), 1)])]),
										_: 3
									}, 8, ["class"])) : (0, vue_exports.createCommentVNode)("", true)], 2),
									(0, vue_exports.renderSlot)(_ctx.$slots, "actions"),
									props.close || !!slots.close ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)((0, vue_exports.unref)(DialogClose_default), {
										key: 0,
										"as-child": ""
									}, {
										default: (0, vue_exports.withCtx)(() => [(0, vue_exports.renderSlot)(_ctx.$slots, "close", {
											close,
											ui: ui.value
										}, () => [props.close ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)(_sfc_main$8, (0, vue_exports.mergeProps)({
											key: 0,
											icon: __props.closeIcon || (0, vue_exports.unref)(appConfig).ui.icons.close,
											color: "neutral",
											variant: "ghost",
											"aria-label": (0, vue_exports.unref)(t)("slideover.close")
										}, typeof props.close === "object" ? props.close : {}, { class: ui.value.close({ class: props.ui?.close }) }), null, 16, [
											"icon",
											"aria-label",
											"class"
										])) : (0, vue_exports.createCommentVNode)("", true)])]),
										_: 2
									}, 1024)) : (0, vue_exports.createCommentVNode)("", true)
								])], 2)) : (0, vue_exports.createCommentVNode)("", true),
								(0, vue_exports.createVNode)("div", { class: ui.value.body({ class: props.ui?.body }) }, [(0, vue_exports.renderSlot)(_ctx.$slots, "body", { close })], 2),
								!!slots.footer ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)("div", {
									key: 1,
									class: ui.value.footer({ class: props.ui?.footer })
								}, [(0, vue_exports.renderSlot)(_ctx.$slots, "footer", { close })], 2)) : (0, vue_exports.createCommentVNode)("", true)
							])]),
							_: 2
						}, 1040, [
							"data-side",
							"class",
							"onAfterEnter",
							"onAfterLeave"
						])]),
						_: 2
					}, 1040)];
				}),
				_: 3
			}, _parent));
		};
	}
};
var _sfc_setup = _sfc_main.setup;
_sfc_main.setup = (props, ctx) => {
	const ssrContext = (0, vue_exports.useSSRContext)();
	(ssrContext.modules || (ssrContext.modules = /* @__PURE__ */ new Set())).add("../../node_modules/.pnpm/@nuxt+ui@3.3.7_@babel+parse_490ae0fdc456c36fbd5162cffe7645db/node_modules/@nuxt/ui/dist/runtime/components/Slideover.vue");
	return _sfc_setup ? _sfc_setup(props, ctx) : void 0;
};

export { _sfc_main as _ };
//# sourceMappingURL=Slideover-D-x5PUsT.mjs.map
