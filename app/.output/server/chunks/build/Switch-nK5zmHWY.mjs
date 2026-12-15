import { v as vue_exports, c as useAppConfig, a5 as useForwardProps, D as reactivePick, i as useFormField, t as tv, s as server_renderer_exports, P as Primitive, d as _sfc_main$13, z as useVModel, o as useForwardExpose, F as createContext } from '../virtual/entry.mjs';
import { u as useFormControl, V as VisuallyHiddenInput_default } from './VisuallyHiddenInput-Dcvm-_E8.mjs';
import { L as Label_default } from './Card-Bt5pEAU2.mjs';

// ../node_modules/.pnpm/reka-ui@2.6.0_typescript@5.9.3_vue@3.5.47_typescript@5.9.3_/node_modules/reka-ui/dist/Switch/SwitchRoot.js
var [injectSwitchRootContext, provideSwitchRootContext] = createContext("SwitchRoot");
var SwitchRoot_default = /* @__PURE__ */ (0, vue_exports.defineComponent)({
	__name: "SwitchRoot",
	props: {
		defaultValue: {
			type: Boolean,
			required: false
		},
		modelValue: {
			type: [Boolean, null],
			required: false,
			default: void 0
		},
		disabled: {
			type: Boolean,
			required: false
		},
		id: {
			type: String,
			required: false
		},
		value: {
			type: String,
			required: false,
			default: "on"
		},
		asChild: {
			type: Boolean,
			required: false
		},
		as: {
			type: null,
			required: false,
			default: "button"
		},
		name: {
			type: String,
			required: false
		},
		required: {
			type: Boolean,
			required: false
		}
	},
	emits: ["update:modelValue"],
	setup(__props, { emit: __emit }) {
		const props = __props;
		const emit = __emit;
		const { disabled } = (0, vue_exports.toRefs)(props);
		const modelValue = useVModel(props, "modelValue", emit, {
			defaultValue: props.defaultValue,
			passive: props.modelValue === void 0
		});
		function toggleCheck() {
			if (disabled.value) return;
			modelValue.value = !modelValue.value;
		}
		const { forwardRef, currentElement } = useForwardExpose();
		const isFormControl = useFormControl(currentElement);
		const ariaLabel = (0, vue_exports.computed)(() => props.id && currentElement.value ? (void 0).querySelector(`[for="${props.id}"]`)?.innerText : void 0);
		provideSwitchRootContext({
			modelValue,
			toggleCheck,
			disabled
		});
		return (_ctx, _cache) => {
			return (0, vue_exports.openBlock)(), (0, vue_exports.createBlock)((0, vue_exports.unref)(Primitive), (0, vue_exports.mergeProps)(_ctx.$attrs, {
				id: _ctx.id,
				ref: (0, vue_exports.unref)(forwardRef),
				role: "switch",
				type: _ctx.as === "button" ? "button" : void 0,
				value: _ctx.value,
				"aria-label": _ctx.$attrs["aria-label"] || ariaLabel.value,
				"aria-checked": (0, vue_exports.unref)(modelValue),
				"aria-required": _ctx.required,
				"data-state": (0, vue_exports.unref)(modelValue) ? "checked" : "unchecked",
				"data-disabled": (0, vue_exports.unref)(disabled) ? "" : void 0,
				"as-child": _ctx.asChild,
				as: _ctx.as,
				disabled: (0, vue_exports.unref)(disabled),
				onClick: toggleCheck,
				onKeydown: (0, vue_exports.withKeys)((0, vue_exports.withModifiers)(toggleCheck, ["prevent"]), ["enter"])
			}), {
				default: (0, vue_exports.withCtx)(() => [(0, vue_exports.renderSlot)(_ctx.$slots, "default", { modelValue: (0, vue_exports.unref)(modelValue) }), (0, vue_exports.unref)(isFormControl) && _ctx.name ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)((0, vue_exports.unref)(VisuallyHiddenInput_default), {
					key: 0,
					type: "checkbox",
					name: _ctx.name,
					disabled: (0, vue_exports.unref)(disabled),
					required: _ctx.required,
					value: _ctx.value,
					checked: !!(0, vue_exports.unref)(modelValue)
				}, null, 8, [
					"name",
					"disabled",
					"required",
					"value",
					"checked"
				])) : (0, vue_exports.createCommentVNode)("v-if", true)]),
				_: 3
			}, 16, [
				"id",
				"type",
				"value",
				"aria-label",
				"aria-checked",
				"aria-required",
				"data-state",
				"data-disabled",
				"as-child",
				"as",
				"disabled",
				"onKeydown"
			]);
		};
	}
});
// ../node_modules/.pnpm/reka-ui@2.6.0_typescript@5.9.3_vue@3.5.47_typescript@5.9.3_/node_modules/reka-ui/dist/Switch/SwitchThumb.js
var SwitchThumb_default = /* @__PURE__ */ (0, vue_exports.defineComponent)({
	__name: "SwitchThumb",
	props: {
		asChild: {
			type: Boolean,
			required: false
		},
		as: {
			type: null,
			required: false,
			default: "span"
		}
	},
	setup(__props) {
		const rootContext = injectSwitchRootContext();
		useForwardExpose();
		return (_ctx, _cache) => {
			return (0, vue_exports.openBlock)(), (0, vue_exports.createBlock)((0, vue_exports.unref)(Primitive), {
				"data-state": (0, vue_exports.unref)(rootContext).modelValue?.value ? "checked" : "unchecked",
				"data-disabled": (0, vue_exports.unref)(rootContext).disabled.value ? "" : void 0,
				"as-child": _ctx.asChild,
				as: _ctx.as
			}, {
				default: (0, vue_exports.withCtx)(() => [(0, vue_exports.renderSlot)(_ctx.$slots, "default")]),
				_: 3
			}, 8, [
				"data-state",
				"data-disabled",
				"as-child",
				"as"
			]);
		};
	}
});
// virtual:nuxt:%23build%2Fui%2Fswitch.ts
var virtual_nuxt__23build_2Fui_2Fswitch_default = {
	"slots": {
		"root": "relative flex items-start",
		"base": ["inline-flex items-center shrink-0 rounded-full border-2 border-transparent focus-visible:outline-2 focus-visible:outline-offset-2 data-[state=unchecked]:bg-accented", "transition-[background] duration-200"],
		"container": "flex items-center",
		"thumb": "group pointer-events-none rounded-full bg-default shadow-lg ring-0 transition-transform duration-200 data-[state=unchecked]:translate-x-0 data-[state=unchecked]:rtl:-translate-x-0 flex items-center justify-center",
		"icon": ["absolute shrink-0 group-data-[state=unchecked]:text-dimmed opacity-0 size-10/12", "transition-[color,opacity] duration-200"],
		"wrapper": "ms-2",
		"label": "block font-medium text-default",
		"description": "text-muted"
	},
	"variants": {
		"color": {
			"primary": {
				"base": "data-[state=checked]:bg-primary focus-visible:outline-primary",
				"icon": "group-data-[state=checked]:text-primary"
			},
			"secondary": {
				"base": "data-[state=checked]:bg-secondary focus-visible:outline-secondary",
				"icon": "group-data-[state=checked]:text-secondary"
			},
			"success": {
				"base": "data-[state=checked]:bg-success focus-visible:outline-success",
				"icon": "group-data-[state=checked]:text-success"
			},
			"info": {
				"base": "data-[state=checked]:bg-info focus-visible:outline-info",
				"icon": "group-data-[state=checked]:text-info"
			},
			"warning": {
				"base": "data-[state=checked]:bg-warning focus-visible:outline-warning",
				"icon": "group-data-[state=checked]:text-warning"
			},
			"error": {
				"base": "data-[state=checked]:bg-error focus-visible:outline-error",
				"icon": "group-data-[state=checked]:text-error"
			},
			"neutral": {
				"base": "data-[state=checked]:bg-inverted focus-visible:outline-inverted",
				"icon": "group-data-[state=checked]:text-highlighted"
			}
		},
		"size": {
			"xs": {
				"base": "w-7",
				"container": "h-4",
				"thumb": "size-3 data-[state=checked]:translate-x-3 data-[state=checked]:rtl:-translate-x-3",
				"wrapper": "text-xs"
			},
			"sm": {
				"base": "w-8",
				"container": "h-4",
				"thumb": "size-3.5 data-[state=checked]:translate-x-3.5 data-[state=checked]:rtl:-translate-x-3.5",
				"wrapper": "text-xs"
			},
			"md": {
				"base": "w-9",
				"container": "h-5",
				"thumb": "size-4 data-[state=checked]:translate-x-4 data-[state=checked]:rtl:-translate-x-4",
				"wrapper": "text-sm"
			},
			"lg": {
				"base": "w-10",
				"container": "h-5",
				"thumb": "size-4.5 data-[state=checked]:translate-x-4.5 data-[state=checked]:rtl:-translate-x-4.5",
				"wrapper": "text-sm"
			},
			"xl": {
				"base": "w-11",
				"container": "h-6",
				"thumb": "size-5 data-[state=checked]:translate-x-5 data-[state=checked]:rtl:-translate-x-5",
				"wrapper": "text-base"
			}
		},
		"checked": { "true": { "icon": "group-data-[state=checked]:opacity-100" } },
		"unchecked": { "true": { "icon": "group-data-[state=unchecked]:opacity-100" } },
		"loading": { "true": { "icon": "animate-spin" } },
		"required": { "true": { "label": "after:content-['*'] after:ms-0.5 after:text-error" } },
		"disabled": { "true": {
			"base": "cursor-not-allowed opacity-75",
			"label": "cursor-not-allowed opacity-75",
			"description": "cursor-not-allowed opacity-75"
		} }
	},
	"defaultVariants": {
		"color": "primary",
		"size": "md"
	}
};
// ../node_modules/.pnpm/@nuxt+ui@3.3.7_@babel+parse_490ae0fdc456c36fbd5162cffe7645db/node_modules/@nuxt/ui/dist/runtime/components/Switch.vue
var _sfc_main = /*@__PURE__*/ Object.assign({ inheritAttrs: false }, {
	__name: "USwitch",
	__ssrInlineRender: true,
	props: /*@__PURE__*/ (0, vue_exports.mergeModels)({
		as: {
			type: null,
			required: false
		},
		color: {
			type: null,
			required: false
		},
		size: {
			type: null,
			required: false
		},
		loading: {
			type: Boolean,
			required: false
		},
		loadingIcon: {
			type: String,
			required: false
		},
		checkedIcon: {
			type: String,
			required: false
		},
		uncheckedIcon: {
			type: String,
			required: false
		},
		label: {
			type: String,
			required: false
		},
		description: {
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
		},
		disabled: {
			type: Boolean,
			required: false
		},
		id: {
			type: String,
			required: false
		},
		name: {
			type: String,
			required: false
		},
		required: {
			type: Boolean,
			required: false
		},
		value: {
			type: String,
			required: false
		},
		defaultValue: {
			type: Boolean,
			required: false
		}
	}, {
		"modelValue": {
			type: Boolean,
			default: void 0
		},
		"modelModifiers": {}
	}),
	emits: /*@__PURE__*/ (0, vue_exports.mergeModels)(["change"], ["update:modelValue"]),
	setup(__props, { emit: __emit }) {
		const props = __props;
		const slots = (0, vue_exports.useSlots)();
		const emits = __emit;
		const modelValue = (0, vue_exports.useModel)(__props, "modelValue", {
			type: Boolean,
			default: void 0
		});
		const appConfig = useAppConfig();
		const rootProps = useForwardProps(reactivePick(props, "required", "value", "defaultValue"));
		const { id: _id, emitFormChange, emitFormInput, size, color, name, disabled, ariaAttrs } = useFormField(props);
		const id = _id.value ?? (0, vue_exports.useId)();
		const ui = (0, vue_exports.computed)(() => tv({
			extend: tv(virtual_nuxt__23build_2Fui_2Fswitch_default),
			...appConfig.ui?.switch || {}
		})({
			size: size.value,
			color: color.value,
			required: props.required,
			loading: props.loading,
			disabled: disabled.value || props.loading
		}));
		function onUpdate(value) {
			const event = new Event("change", { target: { value } });
			emits("change", event);
			emitFormChange();
			emitFormInput();
		}
		return (_ctx, _push, _parent, _attrs) => {
			_push((0, server_renderer_exports.ssrRenderComponent)((0, vue_exports.unref)(Primitive), (0, vue_exports.mergeProps)({
				as: __props.as,
				class: ui.value.root({ class: [props.ui?.root, props.class] })
			}, _attrs), {
				default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
					if (_push) {
						_push(`<div class="${(0, server_renderer_exports.ssrRenderClass)(ui.value.container({ class: props.ui?.container }))}"${_scopeId}>`);
						_push((0, server_renderer_exports.ssrRenderComponent)((0, vue_exports.unref)(SwitchRoot_default), (0, vue_exports.mergeProps)({ id: (0, vue_exports.unref)(id) }, {
							...(0, vue_exports.unref)(rootProps),
							..._ctx.$attrs,
							...(0, vue_exports.unref)(ariaAttrs)
						}, {
							modelValue: modelValue.value,
							"onUpdate:modelValue": [($event) => modelValue.value = $event, onUpdate],
							name: (0, vue_exports.unref)(name),
							disabled: (0, vue_exports.unref)(disabled) || __props.loading,
							class: ui.value.base({ class: props.ui?.base })
						}), {
							default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
								if (_push) _push((0, server_renderer_exports.ssrRenderComponent)((0, vue_exports.unref)(SwitchThumb_default), { class: ui.value.thumb({ class: props.ui?.thumb }) }, {
									default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
										if (_push) {
											if (__props.loading) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$13, {
												name: __props.loadingIcon || (0, vue_exports.unref)(appConfig).ui.icons.loading,
												class: ui.value.icon({
													class: props.ui?.icon,
													checked: true,
													unchecked: true
												})
											}, null, _parent, _scopeId));
											else {
												_push(`<!--[-->`);
												if (__props.checkedIcon) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$13, {
													name: __props.checkedIcon,
													class: ui.value.icon({
														class: props.ui?.icon,
														checked: true
													})
												}, null, _parent, _scopeId));
												else _push(`<!---->`);
												if (__props.uncheckedIcon) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$13, {
													name: __props.uncheckedIcon,
													class: ui.value.icon({
														class: props.ui?.icon,
														unchecked: true
													})
												}, null, _parent, _scopeId));
												else _push(`<!---->`);
												_push(`<!--]-->`);
											}
										} else return [__props.loading ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)(_sfc_main$13, {
											key: 0,
											name: __props.loadingIcon || (0, vue_exports.unref)(appConfig).ui.icons.loading,
											class: ui.value.icon({
												class: props.ui?.icon,
												checked: true,
												unchecked: true
											})
										}, null, 8, ["name", "class"])) : ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)(vue_exports.Fragment, { key: 1 }, [__props.checkedIcon ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)(_sfc_main$13, {
											key: 0,
											name: __props.checkedIcon,
											class: ui.value.icon({
												class: props.ui?.icon,
												checked: true
											})
										}, null, 8, ["name", "class"])) : (0, vue_exports.createCommentVNode)("", true), __props.uncheckedIcon ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)(_sfc_main$13, {
											key: 1,
											name: __props.uncheckedIcon,
											class: ui.value.icon({
												class: props.ui?.icon,
												unchecked: true
											})
										}, null, 8, ["name", "class"])) : (0, vue_exports.createCommentVNode)("", true)], 64))];
									}),
									_: 1
								}, _parent, _scopeId));
								else return [(0, vue_exports.createVNode)((0, vue_exports.unref)(SwitchThumb_default), { class: ui.value.thumb({ class: props.ui?.thumb }) }, {
									default: (0, vue_exports.withCtx)(() => [__props.loading ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)(_sfc_main$13, {
										key: 0,
										name: __props.loadingIcon || (0, vue_exports.unref)(appConfig).ui.icons.loading,
										class: ui.value.icon({
											class: props.ui?.icon,
											checked: true,
											unchecked: true
										})
									}, null, 8, ["name", "class"])) : ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)(vue_exports.Fragment, { key: 1 }, [__props.checkedIcon ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)(_sfc_main$13, {
										key: 0,
										name: __props.checkedIcon,
										class: ui.value.icon({
											class: props.ui?.icon,
											checked: true
										})
									}, null, 8, ["name", "class"])) : (0, vue_exports.createCommentVNode)("", true), __props.uncheckedIcon ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)(_sfc_main$13, {
										key: 1,
										name: __props.uncheckedIcon,
										class: ui.value.icon({
											class: props.ui?.icon,
											unchecked: true
										})
									}, null, 8, ["name", "class"])) : (0, vue_exports.createCommentVNode)("", true)], 64))]),
									_: 1
								}, 8, ["class"])];
							}),
							_: 1
						}, _parent, _scopeId));
						_push(`</div>`);
						if (__props.label || !!slots.label || __props.description || !!slots.description) {
							_push(`<div class="${(0, server_renderer_exports.ssrRenderClass)(ui.value.wrapper({ class: props.ui?.wrapper }))}"${_scopeId}>`);
							if (__props.label || !!slots.label) _push((0, server_renderer_exports.ssrRenderComponent)((0, vue_exports.unref)(Label_default), {
								for: (0, vue_exports.unref)(id),
								class: ui.value.label({ class: props.ui?.label })
							}, {
								default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
									if (_push) (0, server_renderer_exports.ssrRenderSlot)(_ctx.$slots, "label", { label: __props.label }, () => {
										_push(`${(0, server_renderer_exports.ssrInterpolate)(__props.label)}`);
									}, _push, _parent, _scopeId);
									else return [(0, vue_exports.renderSlot)(_ctx.$slots, "label", { label: __props.label }, () => [(0, vue_exports.createTextVNode)((0, vue_exports.toDisplayString)(__props.label), 1)])];
								}),
								_: 3
							}, _parent, _scopeId));
							else _push(`<!---->`);
							if (__props.description || !!slots.description) {
								_push(`<p class="${(0, server_renderer_exports.ssrRenderClass)(ui.value.description({ class: props.ui?.description }))}"${_scopeId}>`);
								(0, server_renderer_exports.ssrRenderSlot)(_ctx.$slots, "description", { description: __props.description }, () => {
									_push(`${(0, server_renderer_exports.ssrInterpolate)(__props.description)}`);
								}, _push, _parent, _scopeId);
								_push(`</p>`);
							} else _push(`<!---->`);
							_push(`</div>`);
						} else _push(`<!---->`);
					} else return [(0, vue_exports.createVNode)("div", { class: ui.value.container({ class: props.ui?.container }) }, [(0, vue_exports.createVNode)((0, vue_exports.unref)(SwitchRoot_default), (0, vue_exports.mergeProps)({ id: (0, vue_exports.unref)(id) }, {
						...(0, vue_exports.unref)(rootProps),
						..._ctx.$attrs,
						...(0, vue_exports.unref)(ariaAttrs)
					}, {
						modelValue: modelValue.value,
						"onUpdate:modelValue": [($event) => modelValue.value = $event, onUpdate],
						name: (0, vue_exports.unref)(name),
						disabled: (0, vue_exports.unref)(disabled) || __props.loading,
						class: ui.value.base({ class: props.ui?.base })
					}), {
						default: (0, vue_exports.withCtx)(() => [(0, vue_exports.createVNode)((0, vue_exports.unref)(SwitchThumb_default), { class: ui.value.thumb({ class: props.ui?.thumb }) }, {
							default: (0, vue_exports.withCtx)(() => [__props.loading ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)(_sfc_main$13, {
								key: 0,
								name: __props.loadingIcon || (0, vue_exports.unref)(appConfig).ui.icons.loading,
								class: ui.value.icon({
									class: props.ui?.icon,
									checked: true,
									unchecked: true
								})
							}, null, 8, ["name", "class"])) : ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)(vue_exports.Fragment, { key: 1 }, [__props.checkedIcon ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)(_sfc_main$13, {
								key: 0,
								name: __props.checkedIcon,
								class: ui.value.icon({
									class: props.ui?.icon,
									checked: true
								})
							}, null, 8, ["name", "class"])) : (0, vue_exports.createCommentVNode)("", true), __props.uncheckedIcon ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)(_sfc_main$13, {
								key: 1,
								name: __props.uncheckedIcon,
								class: ui.value.icon({
									class: props.ui?.icon,
									unchecked: true
								})
							}, null, 8, ["name", "class"])) : (0, vue_exports.createCommentVNode)("", true)], 64))]),
							_: 1
						}, 8, ["class"])]),
						_: 1
					}, 16, [
						"id",
						"modelValue",
						"onUpdate:modelValue",
						"name",
						"disabled",
						"class"
					])], 2), __props.label || !!slots.label || __props.description || !!slots.description ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)("div", {
						key: 0,
						class: ui.value.wrapper({ class: props.ui?.wrapper })
					}, [__props.label || !!slots.label ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)((0, vue_exports.unref)(Label_default), {
						key: 0,
						for: (0, vue_exports.unref)(id),
						class: ui.value.label({ class: props.ui?.label })
					}, {
						default: (0, vue_exports.withCtx)(() => [(0, vue_exports.renderSlot)(_ctx.$slots, "label", { label: __props.label }, () => [(0, vue_exports.createTextVNode)((0, vue_exports.toDisplayString)(__props.label), 1)])]),
						_: 3
					}, 8, ["for", "class"])) : (0, vue_exports.createCommentVNode)("", true), __props.description || !!slots.description ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)("p", {
						key: 1,
						class: ui.value.description({ class: props.ui?.description })
					}, [(0, vue_exports.renderSlot)(_ctx.$slots, "description", { description: __props.description }, () => [(0, vue_exports.createTextVNode)((0, vue_exports.toDisplayString)(__props.description), 1)])], 2)) : (0, vue_exports.createCommentVNode)("", true)], 2)) : (0, vue_exports.createCommentVNode)("", true)];
				}),
				_: 3
			}, _parent));
		};
	}
});
var _sfc_setup = _sfc_main.setup;
_sfc_main.setup = (props, ctx) => {
	const ssrContext = (0, vue_exports.useSSRContext)();
	(ssrContext.modules || (ssrContext.modules = /* @__PURE__ */ new Set())).add("../../node_modules/.pnpm/@nuxt+ui@3.3.7_@babel+parse_490ae0fdc456c36fbd5162cffe7645db/node_modules/@nuxt/ui/dist/runtime/components/Switch.vue");
	return _sfc_setup ? _sfc_setup(props, ctx) : void 0;
};

export { _sfc_main as _ };
//# sourceMappingURL=Switch-nK5zmHWY.mjs.map
