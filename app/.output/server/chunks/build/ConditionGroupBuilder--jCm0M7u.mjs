import { v as vue_exports, s as server_renderer_exports, a as ssrRenderList, e as _sfc_main$8 } from '../virtual/entry.mjs';
import { _ as _sfc_main } from './SelectMenu-DBWSLOtR.mjs';
import { b as _sfc_main$2 } from './Card-Bt5pEAU2.mjs';
import { _ as FIELD_OPTIONS, $ as OP_OPTIONS, a0 as emptyCondition } from '../_/nitro.mjs';

// app/components/ConditionGroupBuilder.vue?vue&type=script&setup=true&lang.ts
var ConditionGroupBuilder_vue_vue_type_script_setup_true_lang_default = /*@__PURE__*/ (0, vue_exports.defineComponent)({
	__name: "ConditionGroupBuilder",
	__ssrInlineRender: true,
	props: {
		modelValue: {},
		disabled: { type: Boolean }
	},
	emits: ["update:modelValue"],
	setup(__props, { emit: __emit }) {
		const props = __props;
		const emit = __emit;
		const fieldItems = FIELD_OPTIONS.map((o) => ({
			value: o.value,
			label: o.label
		}));
		const opItems = OP_OPTIONS.map((o) => ({
			value: o.value,
			label: o.label
		}));
		function update(patch) {
			emit("update:modelValue", {
				...props.modelValue,
				...patch
			});
		}
		function updateCondition(index, patch) {
			update({ conditions: props.modelValue.conditions.map((c, i) => i === index ? {
				...c,
				...patch
			} : c) });
		}
		function addCondition() {
			update({ conditions: [...props.modelValue.conditions, emptyCondition()] });
		}
		function removeCondition(index) {
			update({ conditions: props.modelValue.conditions.filter((_, i) => i !== index) });
		}
		return (_ctx, _push, _parent, _attrs) => {
			_push(`<div${(0, server_renderer_exports.ssrRenderAttrs)((0, vue_exports.mergeProps)({ class: "rounded-lg border border-default bg-elevated/20 p-3 space-y-3" }, _attrs))}><div class="flex flex-wrap items-center gap-2 text-sm"><span class="text-dimmed">Match</span><div class="flex rounded-md border border-default overflow-hidden"><button class="${(0, server_renderer_exports.ssrRenderClass)([__props.modelValue.logic === "ALL" ? "bg-primary text-inverted font-medium" : "text-muted hover:bg-elevated", "px-3 py-1 text-sm"])}"${(0, server_renderer_exports.ssrIncludeBooleanAttr)(__props.disabled) ? " disabled" : ""}>ALL</button><button class="${(0, server_renderer_exports.ssrRenderClass)([__props.modelValue.logic === "ANY" ? "bg-primary text-inverted font-medium" : "text-muted hover:bg-elevated", "px-3 py-1 text-sm border-l border-default"])}"${(0, server_renderer_exports.ssrIncludeBooleanAttr)(__props.disabled) ? " disabled" : ""}>ANY</button></div><span class="text-dimmed">of these conditions</span></div><!--[-->`);
			ssrRenderList(__props.modelValue.conditions, (c, i) => {
				_push(`<div class="flex flex-col md:flex-row gap-2 md:items-center">`);
				_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main, {
					"model-value": c.field,
					items: (0, vue_exports.unref)(fieldItems),
					"value-key": "value",
					"label-key": "label",
					size: "sm",
					class: "md:w-32",
					disabled: __props.disabled,
					"onUpdate:modelValue": (v) => updateCondition(i, { field: v })
				}, null, _parent));
				if (c.field === "header") _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$2, {
					"model-value": c.headerName,
					placeholder: "Header name, e.g. X-Project-ID",
					size: "sm",
					class: "md:w-44",
					disabled: __props.disabled,
					"onUpdate:modelValue": (v) => updateCondition(i, { headerName: v })
				}, null, _parent));
				else _push(`<!---->`);
				_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main, {
					"model-value": c.op,
					items: (0, vue_exports.unref)(opItems),
					"value-key": "value",
					"label-key": "label",
					size: "sm",
					class: "md:w-40",
					disabled: __props.disabled,
					"onUpdate:modelValue": (v) => updateCondition(i, { op: v })
				}, null, _parent));
				_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$2, {
					"model-value": c.value,
					placeholder: c.op === "matches_regex" ? "regex pattern" : "value",
					size: "sm",
					class: "flex-1",
					disabled: __props.disabled,
					"onUpdate:modelValue": (v) => updateCondition(i, { value: v })
				}, null, _parent));
				_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
					icon: "i-lucide-x",
					size: "xs",
					color: "neutral",
					variant: "ghost",
					"aria-label": "Remove condition",
					disabled: __props.disabled || __props.modelValue.conditions.length <= 1,
					onClick: ($event) => removeCondition(i)
				}, null, _parent));
				_push(`</div>`);
			});
			_push(`<!--]-->`);
			_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
				icon: "i-lucide-plus",
				size: "xs",
				color: "neutral",
				variant: "outline",
				label: "Add condition",
				disabled: __props.disabled || __props.modelValue.conditions.length >= 20,
				onClick: addCondition
			}, null, _parent));
			_push(`</div>`);
		};
	}
});
// app/components/ConditionGroupBuilder.vue
var _sfc_setup = ConditionGroupBuilder_vue_vue_type_script_setup_true_lang_default.setup;
ConditionGroupBuilder_vue_vue_type_script_setup_true_lang_default.setup = (props, ctx) => {
	const ssrContext = (0, vue_exports.useSSRContext)();
	(ssrContext.modules || (ssrContext.modules = /* @__PURE__ */ new Set())).add("components/ConditionGroupBuilder.vue");
	return _sfc_setup ? _sfc_setup(props, ctx) : void 0;
};
var ConditionGroupBuilder_default = Object.assign(ConditionGroupBuilder_vue_vue_type_script_setup_true_lang_default, { __name: "ConditionGroupBuilder" });

export { ConditionGroupBuilder_default as C };
//# sourceMappingURL=ConditionGroupBuilder--jCm0M7u.mjs.map
