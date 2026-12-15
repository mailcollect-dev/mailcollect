import { v as vue_exports, c as useAppConfig, i as useFormField, j as useButtonGroup, k as useComponentIcons, t as tv, s as server_renderer_exports, P as Primitive, d as _sfc_main$13, _ as _sfc_main$11, l as formErrorsInjectionKey, m as inputIdInjectionKey, n as formFieldInjectionKey, o as useForwardExpose, p as isDef, w as looseToNumber, x as makeDestructurable, y as camelize$1 } from '../virtual/entry.mjs';

// ../node_modules/.pnpm/reka-ui@2.6.0_typescript@5.9.3_vue@3.5.47_typescript@5.9.3_/node_modules/reka-ui/dist/Label/Label.js
var Label_default = /* @__PURE__ */ (0, vue_exports.defineComponent)({
	__name: "Label",
	props: {
		for: {
			type: String,
			required: false
		},
		asChild: {
			type: Boolean,
			required: false
		},
		as: {
			type: null,
			required: false,
			default: "label"
		}
	},
	setup(__props) {
		const props = __props;
		useForwardExpose();
		return (_ctx, _cache) => {
			return (0, vue_exports.openBlock)(), (0, vue_exports.createBlock)((0, vue_exports.unref)(Primitive), (0, vue_exports.mergeProps)(props, { onMousedown: _cache[0] || (_cache[0] = (event) => {
				if (!event.defaultPrevented && event.detail > 1) event.preventDefault();
			}) }), {
				default: (0, vue_exports.withCtx)(() => [(0, vue_exports.renderSlot)(_ctx.$slots, "default")]),
				_: 3
			}, 16);
		};
	}
});
// ../node_modules/.pnpm/@vueuse+core@13.9.0_vue@3.5.47_typescript@5.9.3_/node_modules/@vueuse/core/index.mjs
// @__NO_SIDE_EFFECTS__
function createReusableTemplate(options = {}) {
	const { inheritAttrs = true } = options;
	const render = (0, vue_exports.shallowRef)();
	const define = /*@__PURE__*/ (0, vue_exports.defineComponent)({ setup(_, { slots }) {
		return () => {
			render.value = slots.default;
		};
	} });
	const reuse = /*@__PURE__*/ (0, vue_exports.defineComponent)({
		inheritAttrs,
		props: options.props,
		setup(props, { attrs, slots }) {
			return () => {
				var _a;
				if (!render.value && false);
				const vnode = (_a = render.value) == null ? void 0 : _a.call(render, {
					...options.props == null ? keysToCamelKebabCase(attrs) : props,
					$slots: slots
				});
				return inheritAttrs && (vnode == null ? void 0 : vnode.length) === 1 ? vnode[0] : vnode;
			};
		}
	});
	return makeDestructurable({
		define,
		reuse
	}, [define, reuse]);
}
function keysToCamelKebabCase(obj) {
	const newObj = {};
	for (const key in obj) newObj[camelize$1(key)] = obj[key];
	return newObj;
}
function cloneFnJSON(source) {
	return JSON.parse(JSON.stringify(source));
}
// @__NO_SIDE_EFFECTS__
function useVModel(props, key, emit, options = {}) {
	var _a, _b, _c;
	const { clone = false, passive = false, eventName, deep = false, defaultValue, shouldEmit } = options;
	const vm = (0, vue_exports.getCurrentInstance)();
	const _emit = emit || (vm == null ? void 0 : vm.emit) || ((_a = vm == null ? void 0 : vm.$emit) == null ? void 0 : _a.bind(vm)) || ((_c = (_b = vm == null ? void 0 : vm.proxy) == null ? void 0 : _b.$emit) == null ? void 0 : _c.bind(vm == null ? void 0 : vm.proxy));
	let event = eventName;
	event = event || `update:${key.toString()}`;
	const cloneFn = (val) => !clone ? val : typeof clone === "function" ? clone(val) : cloneFnJSON(val);
	const getValue = () => isDef(props[key]) ? cloneFn(props[key]) : defaultValue;
	const triggerEmit = (value) => {
		if (shouldEmit) {
			if (shouldEmit(value)) _emit(event, value);
		} else _emit(event, value);
	};
	if (passive) {
		const initialValue = getValue();
		const proxy = (0, vue_exports.ref)(initialValue);
		let isUpdating = false;
		(0, vue_exports.watch)(() => props[key], (v) => {
			if (!isUpdating) {
				isUpdating = true;
				proxy.value = cloneFn(v);
				(0, vue_exports.nextTick)(() => isUpdating = false);
			}
		});
		(0, vue_exports.watch)(proxy, (v) => {
			if (!isUpdating && (v !== props[key] || deep)) triggerEmit(v);
		}, { deep });
		return proxy;
	} else return (0, vue_exports.computed)({
		get() {
			return getValue();
		},
		set(value) {
			triggerEmit(value);
		}
	});
}
// virtual:nuxt:%23build%2Fui%2Finput.ts
var virtual_nuxt__23build_2Fui_2Finput_default = {
	"slots": {
		"root": "relative inline-flex items-center",
		"base": ["w-full rounded-md border-0 appearance-none placeholder:text-dimmed focus:outline-none disabled:cursor-not-allowed disabled:opacity-75", "transition-colors"],
		"leading": "absolute inset-y-0 start-0 flex items-center",
		"leadingIcon": "shrink-0 text-dimmed",
		"leadingAvatar": "shrink-0",
		"leadingAvatarSize": "",
		"trailing": "absolute inset-y-0 end-0 flex items-center",
		"trailingIcon": "shrink-0 text-dimmed"
	},
	"variants": {
		"buttonGroup": {
			"horizontal": {
				"root": "group has-focus-visible:z-[1]",
				"base": "group-not-only:group-first:rounded-e-none group-not-only:group-last:rounded-s-none group-not-last:group-not-first:rounded-none"
			},
			"vertical": {
				"root": "group has-focus-visible:z-[1]",
				"base": "group-not-only:group-first:rounded-b-none group-not-only:group-last:rounded-t-none group-not-last:group-not-first:rounded-none"
			}
		},
		"size": {
			"xs": {
				"base": "px-2 py-1 text-xs gap-1",
				"leading": "ps-2",
				"trailing": "pe-2",
				"leadingIcon": "size-4",
				"leadingAvatarSize": "3xs",
				"trailingIcon": "size-4"
			},
			"sm": {
				"base": "px-2.5 py-1.5 text-xs gap-1.5",
				"leading": "ps-2.5",
				"trailing": "pe-2.5",
				"leadingIcon": "size-4",
				"leadingAvatarSize": "3xs",
				"trailingIcon": "size-4"
			},
			"md": {
				"base": "px-2.5 py-1.5 text-sm gap-1.5",
				"leading": "ps-2.5",
				"trailing": "pe-2.5",
				"leadingIcon": "size-5",
				"leadingAvatarSize": "2xs",
				"trailingIcon": "size-5"
			},
			"lg": {
				"base": "px-3 py-2 text-sm gap-2",
				"leading": "ps-3",
				"trailing": "pe-3",
				"leadingIcon": "size-5",
				"leadingAvatarSize": "2xs",
				"trailingIcon": "size-5"
			},
			"xl": {
				"base": "px-3 py-2 text-base gap-2",
				"leading": "ps-3",
				"trailing": "pe-3",
				"leadingIcon": "size-6",
				"leadingAvatarSize": "xs",
				"trailingIcon": "size-6"
			}
		},
		"variant": {
			"outline": "text-highlighted bg-default ring ring-inset ring-accented",
			"soft": "text-highlighted bg-elevated/50 hover:bg-elevated focus:bg-elevated disabled:bg-elevated/50",
			"subtle": "text-highlighted bg-elevated ring ring-inset ring-accented",
			"ghost": "text-highlighted bg-transparent hover:bg-elevated focus:bg-elevated disabled:bg-transparent dark:disabled:bg-transparent",
			"none": "text-highlighted bg-transparent"
		},
		"color": {
			"primary": "",
			"secondary": "",
			"success": "",
			"info": "",
			"warning": "",
			"error": "",
			"neutral": ""
		},
		"leading": { "true": "" },
		"trailing": { "true": "" },
		"loading": { "true": "" },
		"highlight": { "true": "" },
		"type": { "file": "file:me-1.5 file:font-medium file:text-muted file:outline-none" }
	},
	"compoundVariants": [
		{
			"color": "primary",
			"variant": ["outline", "subtle"],
			"class": "focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
		},
		{
			"color": "secondary",
			"variant": ["outline", "subtle"],
			"class": "focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-secondary"
		},
		{
			"color": "success",
			"variant": ["outline", "subtle"],
			"class": "focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-success"
		},
		{
			"color": "info",
			"variant": ["outline", "subtle"],
			"class": "focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-info"
		},
		{
			"color": "warning",
			"variant": ["outline", "subtle"],
			"class": "focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-warning"
		},
		{
			"color": "error",
			"variant": ["outline", "subtle"],
			"class": "focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-error"
		},
		{
			"color": "primary",
			"highlight": true,
			"class": "ring ring-inset ring-primary"
		},
		{
			"color": "secondary",
			"highlight": true,
			"class": "ring ring-inset ring-secondary"
		},
		{
			"color": "success",
			"highlight": true,
			"class": "ring ring-inset ring-success"
		},
		{
			"color": "info",
			"highlight": true,
			"class": "ring ring-inset ring-info"
		},
		{
			"color": "warning",
			"highlight": true,
			"class": "ring ring-inset ring-warning"
		},
		{
			"color": "error",
			"highlight": true,
			"class": "ring ring-inset ring-error"
		},
		{
			"color": "neutral",
			"variant": ["outline", "subtle"],
			"class": "focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-inverted"
		},
		{
			"color": "neutral",
			"highlight": true,
			"class": "ring ring-inset ring-inverted"
		},
		{
			"leading": true,
			"size": "xs",
			"class": "ps-7"
		},
		{
			"leading": true,
			"size": "sm",
			"class": "ps-8"
		},
		{
			"leading": true,
			"size": "md",
			"class": "ps-9"
		},
		{
			"leading": true,
			"size": "lg",
			"class": "ps-10"
		},
		{
			"leading": true,
			"size": "xl",
			"class": "ps-11"
		},
		{
			"trailing": true,
			"size": "xs",
			"class": "pe-7"
		},
		{
			"trailing": true,
			"size": "sm",
			"class": "pe-8"
		},
		{
			"trailing": true,
			"size": "md",
			"class": "pe-9"
		},
		{
			"trailing": true,
			"size": "lg",
			"class": "pe-10"
		},
		{
			"trailing": true,
			"size": "xl",
			"class": "pe-11"
		},
		{
			"loading": true,
			"leading": true,
			"class": { "leadingIcon": "animate-spin" }
		},
		{
			"loading": true,
			"leading": false,
			"trailing": true,
			"class": { "trailingIcon": "animate-spin" }
		}
	],
	"defaultVariants": {
		"size": "md",
		"color": "primary",
		"variant": "outline"
	}
};
// ../node_modules/.pnpm/@nuxt+ui@3.3.7_@babel+parse_490ae0fdc456c36fbd5162cffe7645db/node_modules/@nuxt/ui/dist/runtime/components/Input.vue
var _sfc_main$2 = /*@__PURE__*/ Object.assign({ inheritAttrs: false }, {
	__name: "UInput",
	__ssrInlineRender: true,
	props: {
		as: {
			type: null,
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
		type: {
			type: null,
			required: false,
			default: "text"
		},
		placeholder: {
			type: String,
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
		size: {
			type: null,
			required: false
		},
		required: {
			type: Boolean,
			required: false
		},
		autocomplete: {
			type: null,
			required: false,
			default: "off"
		},
		autofocus: {
			type: Boolean,
			required: false
		},
		autofocusDelay: {
			type: Number,
			required: false,
			default: 0
		},
		disabled: {
			type: Boolean,
			required: false
		},
		highlight: {
			type: Boolean,
			required: false
		},
		modelValue: {
			type: null,
			required: false
		},
		defaultValue: {
			type: null,
			required: false
		},
		modelModifiers: {
			type: Object,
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
		icon: {
			type: String,
			required: false
		},
		avatar: {
			type: Object,
			required: false
		},
		leading: {
			type: Boolean,
			required: false
		},
		leadingIcon: {
			type: String,
			required: false
		},
		trailing: {
			type: Boolean,
			required: false
		},
		trailingIcon: {
			type: String,
			required: false
		},
		loading: {
			type: Boolean,
			required: false
		},
		loadingIcon: {
			type: String,
			required: false
		}
	},
	emits: [
		"update:modelValue",
		"blur",
		"change"
	],
	setup(__props, { expose: __expose, emit: __emit }) {
		const props = __props;
		const emits = __emit;
		const slots = (0, vue_exports.useSlots)();
		const modelValue = /* @__PURE__ */ useVModel(props, "modelValue", emits, { defaultValue: props.defaultValue });
		const appConfig = useAppConfig();
		const { emitFormBlur, emitFormInput, emitFormChange, size: formGroupSize, color, id, name, highlight, disabled, emitFormFocus, ariaAttrs } = useFormField(props, { deferInputValidation: true });
		const { orientation, size: buttonGroupSize } = useButtonGroup(props);
		const { isLeading, isTrailing, leadingIconName, trailingIconName } = useComponentIcons(props);
		const inputSize = (0, vue_exports.computed)(() => buttonGroupSize.value || formGroupSize.value);
		const ui = (0, vue_exports.computed)(() => tv({
			extend: tv(virtual_nuxt__23build_2Fui_2Finput_default),
			...appConfig.ui?.input || {}
		})({
			type: props.type,
			color: color.value,
			variant: props.variant,
			size: inputSize?.value,
			loading: props.loading,
			highlight: highlight.value,
			leading: isLeading.value || !!props.avatar || !!slots.leading,
			trailing: isTrailing.value || !!slots.trailing,
			buttonGroup: orientation.value
		}));
		const inputRef = (0, vue_exports.ref)(null);
		function updateInput(value) {
			if (props.modelModifiers?.trim) value = value?.trim() ?? null;
			if (props.modelModifiers?.number || props.type === "number") value = looseToNumber(value);
			if (props.modelModifiers?.nullify) value ||= null;
			modelValue.value = value;
			emitFormInput();
		}
		function onInput(event) {
			if (!props.modelModifiers?.lazy) updateInput(event.target.value);
		}
		function onChange(event) {
			const value = event.target.value;
			if (props.modelModifiers?.lazy) updateInput(value);
			if (props.modelModifiers?.trim) event.target.value = value.trim();
			emitFormChange();
			emits("change", event);
		}
		function onBlur(event) {
			emitFormBlur();
			emits("blur", event);
		}
		__expose({ inputRef });
		return (_ctx, _push, _parent, _attrs) => {
			_push((0, server_renderer_exports.ssrRenderComponent)((0, vue_exports.unref)(Primitive), (0, vue_exports.mergeProps)({
				as: __props.as,
				class: ui.value.root({ class: [props.ui?.root, props.class] })
			}, _attrs), {
				default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
					if (_push) {
						_push(`<input${(0, server_renderer_exports.ssrRenderAttrs)((0, vue_exports.mergeProps)({
							id: (0, vue_exports.unref)(id),
							ref_key: "inputRef",
							ref: inputRef,
							type: __props.type,
							value: (0, vue_exports.unref)(modelValue),
							name: (0, vue_exports.unref)(name),
							placeholder: __props.placeholder,
							class: ui.value.base({ class: props.ui?.base }),
							disabled: (0, vue_exports.unref)(disabled),
							required: __props.required,
							autocomplete: __props.autocomplete
						}, {
							..._ctx.$attrs,
							...(0, vue_exports.unref)(ariaAttrs)
						}))}${_scopeId}>`);
						(0, server_renderer_exports.ssrRenderSlot)(_ctx.$slots, "default", {}, null, _push, _parent, _scopeId);
						if ((0, vue_exports.unref)(isLeading) || !!__props.avatar || !!slots.leading) {
							_push(`<span class="${(0, server_renderer_exports.ssrRenderClass)(ui.value.leading({ class: props.ui?.leading }))}"${_scopeId}>`);
							(0, server_renderer_exports.ssrRenderSlot)(_ctx.$slots, "leading", {}, () => {
								if ((0, vue_exports.unref)(isLeading) && (0, vue_exports.unref)(leadingIconName)) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$13, {
									name: (0, vue_exports.unref)(leadingIconName),
									class: ui.value.leadingIcon({ class: props.ui?.leadingIcon })
								}, null, _parent, _scopeId));
								else if (!!__props.avatar) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$11, (0, vue_exports.mergeProps)({ size: props.ui?.leadingAvatarSize || ui.value.leadingAvatarSize() }, __props.avatar, { class: ui.value.leadingAvatar({ class: props.ui?.leadingAvatar }) }), null, _parent, _scopeId));
								else _push(`<!---->`);
							}, _push, _parent, _scopeId);
							_push(`</span>`);
						} else _push(`<!---->`);
						if ((0, vue_exports.unref)(isTrailing) || !!slots.trailing) {
							_push(`<span class="${(0, server_renderer_exports.ssrRenderClass)(ui.value.trailing({ class: props.ui?.trailing }))}"${_scopeId}>`);
							(0, server_renderer_exports.ssrRenderSlot)(_ctx.$slots, "trailing", {}, () => {
								if ((0, vue_exports.unref)(trailingIconName)) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$13, {
									name: (0, vue_exports.unref)(trailingIconName),
									class: ui.value.trailingIcon({ class: props.ui?.trailingIcon })
								}, null, _parent, _scopeId));
								else _push(`<!---->`);
							}, _push, _parent, _scopeId);
							_push(`</span>`);
						} else _push(`<!---->`);
					} else return [
						(0, vue_exports.createVNode)("input", (0, vue_exports.mergeProps)({
							id: (0, vue_exports.unref)(id),
							ref_key: "inputRef",
							ref: inputRef,
							type: __props.type,
							value: (0, vue_exports.unref)(modelValue),
							name: (0, vue_exports.unref)(name),
							placeholder: __props.placeholder,
							class: ui.value.base({ class: props.ui?.base }),
							disabled: (0, vue_exports.unref)(disabled),
							required: __props.required,
							autocomplete: __props.autocomplete
						}, {
							..._ctx.$attrs,
							...(0, vue_exports.unref)(ariaAttrs)
						}, {
							onInput,
							onBlur,
							onChange,
							onFocus: (0, vue_exports.unref)(emitFormFocus)
						}), null, 16, [
							"id",
							"type",
							"value",
							"name",
							"placeholder",
							"disabled",
							"required",
							"autocomplete",
							"onFocus"
						]),
						(0, vue_exports.renderSlot)(_ctx.$slots, "default"),
						(0, vue_exports.unref)(isLeading) || !!__props.avatar || !!slots.leading ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)("span", {
							key: 0,
							class: ui.value.leading({ class: props.ui?.leading })
						}, [(0, vue_exports.renderSlot)(_ctx.$slots, "leading", {}, () => [(0, vue_exports.unref)(isLeading) && (0, vue_exports.unref)(leadingIconName) ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)(_sfc_main$13, {
							key: 0,
							name: (0, vue_exports.unref)(leadingIconName),
							class: ui.value.leadingIcon({ class: props.ui?.leadingIcon })
						}, null, 8, ["name", "class"])) : !!__props.avatar ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)(_sfc_main$11, (0, vue_exports.mergeProps)({
							key: 1,
							size: props.ui?.leadingAvatarSize || ui.value.leadingAvatarSize()
						}, __props.avatar, { class: ui.value.leadingAvatar({ class: props.ui?.leadingAvatar }) }), null, 16, ["size", "class"])) : (0, vue_exports.createCommentVNode)("", true)])], 2)) : (0, vue_exports.createCommentVNode)("", true),
						(0, vue_exports.unref)(isTrailing) || !!slots.trailing ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)("span", {
							key: 1,
							class: ui.value.trailing({ class: props.ui?.trailing })
						}, [(0, vue_exports.renderSlot)(_ctx.$slots, "trailing", {}, () => [(0, vue_exports.unref)(trailingIconName) ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)(_sfc_main$13, {
							key: 0,
							name: (0, vue_exports.unref)(trailingIconName),
							class: ui.value.trailingIcon({ class: props.ui?.trailingIcon })
						}, null, 8, ["name", "class"])) : (0, vue_exports.createCommentVNode)("", true)])], 2)) : (0, vue_exports.createCommentVNode)("", true)
					];
				}),
				_: 3
			}, _parent));
		};
	}
});
var _sfc_setup$2 = _sfc_main$2.setup;
_sfc_main$2.setup = (props, ctx) => {
	const ssrContext = (0, vue_exports.useSSRContext)();
	(ssrContext.modules || (ssrContext.modules = /* @__PURE__ */ new Set())).add("../../node_modules/.pnpm/@nuxt+ui@3.3.7_@babel+parse_490ae0fdc456c36fbd5162cffe7645db/node_modules/@nuxt/ui/dist/runtime/components/Input.vue");
	return _sfc_setup$2 ? _sfc_setup$2(props, ctx) : void 0;
};
// virtual:nuxt:%23build%2Fui%2Fform-field.ts
var virtual_nuxt__23build_2Fui_2Fform_field_default = {
	"slots": {
		"root": "",
		"wrapper": "",
		"labelWrapper": "flex content-center items-center justify-between",
		"label": "block font-medium text-default",
		"container": "mt-1 relative",
		"description": "text-muted",
		"error": "mt-2 text-error",
		"hint": "text-muted",
		"help": "mt-2 text-muted"
	},
	"variants": {
		"size": {
			"xs": { "root": "text-xs" },
			"sm": { "root": "text-xs" },
			"md": { "root": "text-sm" },
			"lg": { "root": "text-sm" },
			"xl": { "root": "text-base" }
		},
		"required": { "true": { "label": "after:content-['*'] after:ms-0.5 after:text-error" } }
	},
	"defaultVariants": { "size": "md" }
};
// ../node_modules/.pnpm/@nuxt+ui@3.3.7_@babel+parse_490ae0fdc456c36fbd5162cffe7645db/node_modules/@nuxt/ui/dist/runtime/components/FormField.vue
var _sfc_main$1 = {
	__name: "UFormField",
	__ssrInlineRender: true,
	props: {
		as: {
			type: null,
			required: false
		},
		name: {
			type: String,
			required: false
		},
		errorPattern: {
			type: null,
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
		help: {
			type: String,
			required: false
		},
		error: {
			type: [Boolean, String],
			required: false
		},
		hint: {
			type: String,
			required: false
		},
		size: {
			type: null,
			required: false
		},
		required: {
			type: Boolean,
			required: false
		},
		eagerValidation: {
			type: Boolean,
			required: false
		},
		validateOnInputDelay: {
			type: Number,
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
	setup(__props) {
		const props = __props;
		const slots = (0, vue_exports.useSlots)();
		const appConfig = useAppConfig();
		const ui = (0, vue_exports.computed)(() => tv({
			extend: tv(virtual_nuxt__23build_2Fui_2Fform_field_default),
			...appConfig.ui?.formField || {}
		})({
			size: props.size,
			required: props.required
		}));
		const formErrors = (0, vue_exports.inject)(formErrorsInjectionKey, null);
		const error = (0, vue_exports.computed)(() => props.error || formErrors?.value?.find((error2) => error2.name && (error2.name === props.name || props.errorPattern && error2.name.match(props.errorPattern)))?.message);
		const id = (0, vue_exports.ref)((0, vue_exports.useId)());
		const ariaId = id.value;
		(0, vue_exports.provide)(inputIdInjectionKey, id);
		(0, vue_exports.provide)(formFieldInjectionKey, (0, vue_exports.computed)(() => ({
			error: error.value,
			name: props.name,
			size: props.size,
			eagerValidation: props.eagerValidation,
			validateOnInputDelay: props.validateOnInputDelay,
			errorPattern: props.errorPattern,
			hint: props.hint,
			description: props.description,
			help: props.help,
			ariaId
		})));
		return (_ctx, _push, _parent, _attrs) => {
			_push((0, server_renderer_exports.ssrRenderComponent)((0, vue_exports.unref)(Primitive), (0, vue_exports.mergeProps)({
				as: __props.as,
				class: ui.value.root({ class: [props.ui?.root, props.class] })
			}, _attrs), {
				default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
					if (_push) {
						_push(`<div class="${(0, server_renderer_exports.ssrRenderClass)(ui.value.wrapper({ class: props.ui?.wrapper }))}"${_scopeId}>`);
						if (__props.label || !!slots.label) {
							_push(`<div class="${(0, server_renderer_exports.ssrRenderClass)(ui.value.labelWrapper({ class: props.ui?.labelWrapper }))}"${_scopeId}>`);
							_push((0, server_renderer_exports.ssrRenderComponent)((0, vue_exports.unref)(Label_default), {
								for: id.value,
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
							if (__props.hint || !!slots.hint) {
								_push(`<span${(0, server_renderer_exports.ssrRenderAttr)("id", `${(0, vue_exports.unref)(ariaId)}-hint`)} class="${(0, server_renderer_exports.ssrRenderClass)(ui.value.hint({ class: props.ui?.hint }))}"${_scopeId}>`);
								(0, server_renderer_exports.ssrRenderSlot)(_ctx.$slots, "hint", { hint: __props.hint }, () => {
									_push(`${(0, server_renderer_exports.ssrInterpolate)(__props.hint)}`);
								}, _push, _parent, _scopeId);
								_push(`</span>`);
							} else _push(`<!---->`);
							_push(`</div>`);
						} else _push(`<!---->`);
						if (__props.description || !!slots.description) {
							_push(`<p${(0, server_renderer_exports.ssrRenderAttr)("id", `${(0, vue_exports.unref)(ariaId)}-description`)} class="${(0, server_renderer_exports.ssrRenderClass)(ui.value.description({ class: props.ui?.description }))}"${_scopeId}>`);
							(0, server_renderer_exports.ssrRenderSlot)(_ctx.$slots, "description", { description: __props.description }, () => {
								_push(`${(0, server_renderer_exports.ssrInterpolate)(__props.description)}`);
							}, _push, _parent, _scopeId);
							_push(`</p>`);
						} else _push(`<!---->`);
						_push(`</div><div class="${(0, server_renderer_exports.ssrRenderClass)([(__props.label || !!slots.label || __props.description || !!slots.description) && ui.value.container({ class: props.ui?.container })])}"${_scopeId}>`);
						(0, server_renderer_exports.ssrRenderSlot)(_ctx.$slots, "default", { error: error.value }, null, _push, _parent, _scopeId);
						if (typeof error.value === "string" && error.value || !!slots.error) {
							_push(`<div${(0, server_renderer_exports.ssrRenderAttr)("id", `${(0, vue_exports.unref)(ariaId)}-error`)} class="${(0, server_renderer_exports.ssrRenderClass)(ui.value.error({ class: props.ui?.error }))}"${_scopeId}>`);
							(0, server_renderer_exports.ssrRenderSlot)(_ctx.$slots, "error", { error: error.value }, () => {
								_push(`${(0, server_renderer_exports.ssrInterpolate)(error.value)}`);
							}, _push, _parent, _scopeId);
							_push(`</div>`);
						} else if (__props.help || !!slots.help) {
							_push(`<div${(0, server_renderer_exports.ssrRenderAttr)("id", `${(0, vue_exports.unref)(ariaId)}-help`)} class="${(0, server_renderer_exports.ssrRenderClass)(ui.value.help({ class: props.ui?.help }))}"${_scopeId}>`);
							(0, server_renderer_exports.ssrRenderSlot)(_ctx.$slots, "help", { help: __props.help }, () => {
								_push(`${(0, server_renderer_exports.ssrInterpolate)(__props.help)}`);
							}, _push, _parent, _scopeId);
							_push(`</div>`);
						} else _push(`<!---->`);
						_push(`</div>`);
					} else return [(0, vue_exports.createVNode)("div", { class: ui.value.wrapper({ class: props.ui?.wrapper }) }, [__props.label || !!slots.label ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)("div", {
						key: 0,
						class: ui.value.labelWrapper({ class: props.ui?.labelWrapper })
					}, [(0, vue_exports.createVNode)((0, vue_exports.unref)(Label_default), {
						for: id.value,
						class: ui.value.label({ class: props.ui?.label })
					}, {
						default: (0, vue_exports.withCtx)(() => [(0, vue_exports.renderSlot)(_ctx.$slots, "label", { label: __props.label }, () => [(0, vue_exports.createTextVNode)((0, vue_exports.toDisplayString)(__props.label), 1)])]),
						_: 3
					}, 8, ["for", "class"]), __props.hint || !!slots.hint ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)("span", {
						key: 0,
						id: `${(0, vue_exports.unref)(ariaId)}-hint`,
						class: ui.value.hint({ class: props.ui?.hint })
					}, [(0, vue_exports.renderSlot)(_ctx.$slots, "hint", { hint: __props.hint }, () => [(0, vue_exports.createTextVNode)((0, vue_exports.toDisplayString)(__props.hint), 1)])], 10, ["id"])) : (0, vue_exports.createCommentVNode)("", true)], 2)) : (0, vue_exports.createCommentVNode)("", true), __props.description || !!slots.description ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)("p", {
						key: 1,
						id: `${(0, vue_exports.unref)(ariaId)}-description`,
						class: ui.value.description({ class: props.ui?.description })
					}, [(0, vue_exports.renderSlot)(_ctx.$slots, "description", { description: __props.description }, () => [(0, vue_exports.createTextVNode)((0, vue_exports.toDisplayString)(__props.description), 1)])], 10, ["id"])) : (0, vue_exports.createCommentVNode)("", true)], 2), (0, vue_exports.createVNode)("div", { class: [(__props.label || !!slots.label || __props.description || !!slots.description) && ui.value.container({ class: props.ui?.container })] }, [(0, vue_exports.renderSlot)(_ctx.$slots, "default", { error: error.value }), typeof error.value === "string" && error.value || !!slots.error ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)("div", {
						key: 0,
						id: `${(0, vue_exports.unref)(ariaId)}-error`,
						class: ui.value.error({ class: props.ui?.error })
					}, [(0, vue_exports.renderSlot)(_ctx.$slots, "error", { error: error.value }, () => [(0, vue_exports.createTextVNode)((0, vue_exports.toDisplayString)(error.value), 1)])], 10, ["id"])) : __props.help || !!slots.help ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)("div", {
						key: 1,
						id: `${(0, vue_exports.unref)(ariaId)}-help`,
						class: ui.value.help({ class: props.ui?.help })
					}, [(0, vue_exports.renderSlot)(_ctx.$slots, "help", { help: __props.help }, () => [(0, vue_exports.createTextVNode)((0, vue_exports.toDisplayString)(__props.help), 1)])], 10, ["id"])) : (0, vue_exports.createCommentVNode)("", true)], 2)];
				}),
				_: 3
			}, _parent));
		};
	}
};
var _sfc_setup$1 = _sfc_main$1.setup;
_sfc_main$1.setup = (props, ctx) => {
	const ssrContext = (0, vue_exports.useSSRContext)();
	(ssrContext.modules || (ssrContext.modules = /* @__PURE__ */ new Set())).add("../../node_modules/.pnpm/@nuxt+ui@3.3.7_@babel+parse_490ae0fdc456c36fbd5162cffe7645db/node_modules/@nuxt/ui/dist/runtime/components/FormField.vue");
	return _sfc_setup$1 ? _sfc_setup$1(props, ctx) : void 0;
};
// virtual:nuxt:%23build%2Fui%2Fcard.ts
var virtual_nuxt__23build_2Fui_2Fcard_default = {
	"slots": {
		"root": "rounded-lg overflow-hidden",
		"header": "p-4 sm:px-6",
		"body": "p-4 sm:p-6",
		"footer": "p-4 sm:px-6"
	},
	"variants": { "variant": {
		"solid": { "root": "bg-inverted text-inverted" },
		"outline": { "root": "bg-default ring ring-default divide-y divide-default" },
		"soft": { "root": "bg-elevated/50 divide-y divide-default" },
		"subtle": { "root": "bg-elevated/50 ring ring-default divide-y divide-default" }
	} },
	"defaultVariants": { "variant": "outline" }
};
// ../node_modules/.pnpm/@nuxt+ui@3.3.7_@babel+parse_490ae0fdc456c36fbd5162cffe7645db/node_modules/@nuxt/ui/dist/runtime/components/Card.vue
var _sfc_main = {
	__name: "UCard",
	__ssrInlineRender: true,
	props: {
		as: {
			type: null,
			required: false
		},
		variant: {
			type: null,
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
	setup(__props) {
		const props = __props;
		const slots = (0, vue_exports.useSlots)();
		const appConfig = useAppConfig();
		const ui = (0, vue_exports.computed)(() => tv({
			extend: tv(virtual_nuxt__23build_2Fui_2Fcard_default),
			...appConfig.ui?.card || {}
		})({ variant: props.variant }));
		return (_ctx, _push, _parent, _attrs) => {
			_push((0, server_renderer_exports.ssrRenderComponent)((0, vue_exports.unref)(Primitive), (0, vue_exports.mergeProps)({
				as: __props.as,
				class: ui.value.root({ class: [props.ui?.root, props.class] })
			}, _attrs), {
				default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
					if (_push) {
						if (!!slots.header) {
							_push(`<div class="${(0, server_renderer_exports.ssrRenderClass)(ui.value.header({ class: props.ui?.header }))}"${_scopeId}>`);
							(0, server_renderer_exports.ssrRenderSlot)(_ctx.$slots, "header", {}, null, _push, _parent, _scopeId);
							_push(`</div>`);
						} else _push(`<!---->`);
						if (!!slots.default) {
							_push(`<div class="${(0, server_renderer_exports.ssrRenderClass)(ui.value.body({ class: props.ui?.body }))}"${_scopeId}>`);
							(0, server_renderer_exports.ssrRenderSlot)(_ctx.$slots, "default", {}, null, _push, _parent, _scopeId);
							_push(`</div>`);
						} else _push(`<!---->`);
						if (!!slots.footer) {
							_push(`<div class="${(0, server_renderer_exports.ssrRenderClass)(ui.value.footer({ class: props.ui?.footer }))}"${_scopeId}>`);
							(0, server_renderer_exports.ssrRenderSlot)(_ctx.$slots, "footer", {}, null, _push, _parent, _scopeId);
							_push(`</div>`);
						} else _push(`<!---->`);
					} else return [
						!!slots.header ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)("div", {
							key: 0,
							class: ui.value.header({ class: props.ui?.header })
						}, [(0, vue_exports.renderSlot)(_ctx.$slots, "header")], 2)) : (0, vue_exports.createCommentVNode)("", true),
						!!slots.default ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)("div", {
							key: 1,
							class: ui.value.body({ class: props.ui?.body })
						}, [(0, vue_exports.renderSlot)(_ctx.$slots, "default")], 2)) : (0, vue_exports.createCommentVNode)("", true),
						!!slots.footer ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)("div", {
							key: 2,
							class: ui.value.footer({ class: props.ui?.footer })
						}, [(0, vue_exports.renderSlot)(_ctx.$slots, "footer")], 2)) : (0, vue_exports.createCommentVNode)("", true)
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
	(ssrContext.modules || (ssrContext.modules = /* @__PURE__ */ new Set())).add("../../node_modules/.pnpm/@nuxt+ui@3.3.7_@babel+parse_490ae0fdc456c36fbd5162cffe7645db/node_modules/@nuxt/ui/dist/runtime/components/Card.vue");
	return _sfc_setup ? _sfc_setup(props, ctx) : void 0;
};

export { Label_default as L, _sfc_main as _, _sfc_main$1 as a, _sfc_main$2 as b, createReusableTemplate as c };
//# sourceMappingURL=Card-Bt5pEAU2.mjs.map
