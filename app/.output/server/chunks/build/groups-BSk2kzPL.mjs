import { v as vue_exports, f as useToast, s as server_renderer_exports, e as _sfc_main$8, a as ssrRenderList, d as _sfc_main$13, g as apiFetch, h as errMessage } from '../virtual/entry.mjs';
import { _ as _sfc_main } from './Alert-BWMmgL1s.mjs';
import { _ as _sfc_main$1 } from './Skeleton-Boe6eoni.mjs';
import { E as EmptyState_default } from './EmptyState--b54MQF3.mjs';
import { _ as _sfc_main$2, a as _sfc_main$1$1, b as _sfc_main$2$1 } from './Card-Bt5pEAU2.mjs';
import { _ as _sfc_main$3 } from './Modal-BX0fuPCi.mjs';
import { _ as _sfc_main$4 } from './SelectMenu-DBWSLOtR.mjs';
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
import './PopperArrow-DnpZyEJ1.mjs';
import './VisuallyHiddenInput-Dcvm-_E8.mjs';
import './utils-DQReQ0ZG.mjs';

// app/pages/admin/groups.vue?vue&type=script&setup=true&lang.ts
var groups_vue_vue_type_script_setup_true_lang_default = /*@__PURE__*/ (0, vue_exports.defineComponent)({
	__name: "groups",
	__ssrInlineRender: true,
	setup(__props) {
		const toast = useToast();
		const groups = (0, vue_exports.ref)([]);
		const users = (0, vue_exports.ref)([]);
		const loading = (0, vue_exports.ref)(true);
		const error = (0, vue_exports.ref)("");
		const userItems = (0, vue_exports.computed)(() => users.value.filter((u) => u.enabled).map((u) => ({
			value: u.id,
			label: `${u.name ?? u.email} <${u.email}>`
		})));
		async function load() {
			loading.value = true;
			error.value = "";
			try {
				const [g, u] = await Promise.all([apiFetch("/api/v1/admin/groups"), apiFetch("/api/v1/admin/users")]);
				groups.value = g;
				users.value = u;
			} catch (e) {
				error.value = errMessage(e);
			} finally {
				loading.value = false;
			}
		}
		function memberNames(g) {
			return g.memberIds.map((id) => users.value.find((u) => u.id === id)?.email ?? id).join(", ") || "no members";
		}
		const createOpen = (0, vue_exports.ref)(false);
		const cForm = (0, vue_exports.reactive)({
			name: "",
			memberIds: []
		});
		const cError = (0, vue_exports.ref)("");
		async function doCreate() {
			cError.value = "";
			try {
				await apiFetch("/api/v1/admin/groups", {
					method: "POST",
					body: cForm
				});
				toast.add({
					title: "Group created",
					color: "success"
				});
				createOpen.value = false;
				Object.assign(cForm, {
					name: "",
					memberIds: []
				});
				await load();
			} catch (e) {
				cError.value = errMessage(e);
			}
		}
		const editOpen = (0, vue_exports.ref)(false);
		const eTarget = (0, vue_exports.ref)(null);
		const eForm = (0, vue_exports.reactive)({
			name: "",
			memberIds: []
		});
		const eError = (0, vue_exports.ref)("");
		function startEdit(g) {
			eTarget.value = g;
			Object.assign(eForm, {
				name: g.name,
				memberIds: [...g.memberIds]
			});
			eError.value = "";
			editOpen.value = true;
		}
		async function doEdit() {
			if (!eTarget.value) return;
			eError.value = "";
			try {
				await apiFetch(`/api/v1/admin/groups/${eTarget.value.id}`, {
					method: "PATCH",
					body: eForm
				});
				toast.add({
					title: "Group updated",
					color: "success"
				});
				editOpen.value = false;
				await load();
			} catch (e) {
				eError.value = errMessage(e);
			}
		}
		const delTarget = (0, vue_exports.ref)(null);
		const delOpen = (0, vue_exports.ref)(false);
		async function doDelete() {
			if (!delTarget.value) return;
			try {
				await apiFetch(`/api/v1/admin/groups/${delTarget.value.id}`, { method: "DELETE" });
				toast.add({
					title: "Group deleted — rules targeting it were updated",
					color: "success"
				});
				delOpen.value = false;
				await load();
			} catch (e) {
				toast.add({
					title: "Delete failed",
					description: errMessage(e),
					color: "error"
				});
			}
		}
		return (_ctx, _push, _parent, _attrs) => {
			_push(`<div${(0, server_renderer_exports.ssrRenderAttrs)((0, vue_exports.mergeProps)({ class: "max-w-4xl mx-auto p-4 pb-16" }, _attrs))}><div class="flex items-center justify-between mb-4"><h1 class="text-xl font-semibold">Groups</h1>`);
			_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
				icon: "i-lucide-users-round-plus",
				label: "Create group",
				onClick: ($event) => createOpen.value = true
			}, null, _parent));
			_push(`</div><p class="text-sm text-muted mb-4">Groups are visibility-rule targets: one rule can address a whole team.</p>`);
			if ((0, vue_exports.unref)(error)) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main, {
				color: "error",
				variant: "subtle",
				icon: "i-lucide-triangle-alert",
				title: "Could not load groups",
				description: (0, vue_exports.unref)(error),
				class: "mb-3"
			}, null, _parent));
			else _push(`<!---->`);
			if ((0, vue_exports.unref)(loading)) {
				_push(`<div class="space-y-2"><!--[-->`);
				ssrRenderList(3, (i) => {
					_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$1, {
						key: i,
						class: "h-20 w-full rounded-lg"
					}, null, _parent));
				});
				_push(`<!--]--></div>`);
			} else if (!(0, vue_exports.unref)(groups).length) _push((0, server_renderer_exports.ssrRenderComponent)(EmptyState_default, {
				icon: "i-lucide-users",
				color: "neutral",
				title: "No groups",
				description: "Create a group to target visibility rules at a team."
			}, null, _parent));
			else {
				_push(`<div class="space-y-2"><!--[-->`);
				ssrRenderList((0, vue_exports.unref)(groups), (g) => {
					_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$2, { key: g.id }, {
						default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
							if (_push) {
								_push(`<div class="flex flex-wrap items-center gap-3"${_scopeId}>`);
								_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$13, {
									name: "i-lucide-users",
									class: "size-5 text-dimmed"
								}, null, _parent, _scopeId));
								_push(`<div class="min-w-0 flex-1"${_scopeId}><div class="font-medium"${_scopeId}>${(0, server_renderer_exports.ssrInterpolate)(g.name)}</div><div class="text-xs text-muted"${_scopeId}>${(0, server_renderer_exports.ssrInterpolate)(memberNames(g))}</div></div>`);
								_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
									size: "xs",
									variant: "ghost",
									color: "neutral",
									icon: "i-lucide-pencil",
									"aria-label": "Edit group",
									onClick: ($event) => startEdit(g)
								}, null, _parent, _scopeId));
								_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
									size: "xs",
									variant: "ghost",
									color: "error",
									icon: "i-lucide-trash-2",
									"aria-label": "Delete group",
									onClick: ($event) => {
										delTarget.value = g;
										delOpen.value = true;
									}
								}, null, _parent, _scopeId));
								_push(`</div>`);
							} else return [(0, vue_exports.createVNode)("div", { class: "flex flex-wrap items-center gap-3" }, [
								(0, vue_exports.createVNode)(_sfc_main$13, {
									name: "i-lucide-users",
									class: "size-5 text-dimmed"
								}),
								(0, vue_exports.createVNode)("div", { class: "min-w-0 flex-1" }, [(0, vue_exports.createVNode)("div", { class: "font-medium" }, (0, vue_exports.toDisplayString)(g.name), 1), (0, vue_exports.createVNode)("div", { class: "text-xs text-muted" }, (0, vue_exports.toDisplayString)(memberNames(g)), 1)]),
								(0, vue_exports.createVNode)(_sfc_main$8, {
									size: "xs",
									variant: "ghost",
									color: "neutral",
									icon: "i-lucide-pencil",
									"aria-label": "Edit group",
									onClick: ($event) => startEdit(g)
								}, null, 8, ["onClick"]),
								(0, vue_exports.createVNode)(_sfc_main$8, {
									size: "xs",
									variant: "ghost",
									color: "error",
									icon: "i-lucide-trash-2",
									"aria-label": "Delete group",
									onClick: ($event) => {
										delTarget.value = g;
										delOpen.value = true;
									}
								}, null, 8, ["onClick"])
							])];
						}),
						_: 2
					}, _parent));
				});
				_push(`<!--]--></div>`);
			}
			_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$3, {
				open: (0, vue_exports.unref)(createOpen),
				"onUpdate:open": ($event) => (0, vue_exports.isRef)(createOpen) ? createOpen.value = $event : null,
				title: "Create group"
			}, {
				body: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
					if (_push) {
						_push(`<div class="space-y-3"${_scopeId}>`);
						if ((0, vue_exports.unref)(cError)) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main, {
							color: "error",
							variant: "subtle",
							title: (0, vue_exports.unref)(cError)
						}, null, _parent, _scopeId));
						else _push(`<!---->`);
						_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$1$1, { label: "Name" }, {
							default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
								if (_push) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$2$1, {
									modelValue: (0, vue_exports.unref)(cForm).name,
									"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(cForm).name = $event,
									class: "w-full"
								}, null, _parent, _scopeId));
								else return [(0, vue_exports.createVNode)(_sfc_main$2$1, {
									modelValue: (0, vue_exports.unref)(cForm).name,
									"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(cForm).name = $event,
									class: "w-full"
								}, null, 8, ["modelValue", "onUpdate:modelValue"])];
							}),
							_: 1
						}, _parent, _scopeId));
						_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$1$1, { label: "Members" }, {
							default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
								if (_push) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$4, {
									modelValue: (0, vue_exports.unref)(cForm).memberIds,
									"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(cForm).memberIds = $event,
									items: (0, vue_exports.unref)(userItems),
									"value-key": "value",
									"label-key": "label",
									multiple: "",
									placeholder: "Select members…",
									class: "w-full"
								}, null, _parent, _scopeId));
								else return [(0, vue_exports.createVNode)(_sfc_main$4, {
									modelValue: (0, vue_exports.unref)(cForm).memberIds,
									"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(cForm).memberIds = $event,
									items: (0, vue_exports.unref)(userItems),
									"value-key": "value",
									"label-key": "label",
									multiple: "",
									placeholder: "Select members…",
									class: "w-full"
								}, null, 8, [
									"modelValue",
									"onUpdate:modelValue",
									"items"
								])];
							}),
							_: 1
						}, _parent, _scopeId));
						_push(`</div>`);
					} else return [(0, vue_exports.createVNode)("div", { class: "space-y-3" }, [
						(0, vue_exports.unref)(cError) ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)(_sfc_main, {
							key: 0,
							color: "error",
							variant: "subtle",
							title: (0, vue_exports.unref)(cError)
						}, null, 8, ["title"])) : (0, vue_exports.createCommentVNode)("", true),
						(0, vue_exports.createVNode)(_sfc_main$1$1, { label: "Name" }, {
							default: (0, vue_exports.withCtx)(() => [(0, vue_exports.createVNode)(_sfc_main$2$1, {
								modelValue: (0, vue_exports.unref)(cForm).name,
								"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(cForm).name = $event,
								class: "w-full"
							}, null, 8, ["modelValue", "onUpdate:modelValue"])]),
							_: 1
						}),
						(0, vue_exports.createVNode)(_sfc_main$1$1, { label: "Members" }, {
							default: (0, vue_exports.withCtx)(() => [(0, vue_exports.createVNode)(_sfc_main$4, {
								modelValue: (0, vue_exports.unref)(cForm).memberIds,
								"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(cForm).memberIds = $event,
								items: (0, vue_exports.unref)(userItems),
								"value-key": "value",
								"label-key": "label",
								multiple: "",
								placeholder: "Select members…",
								class: "w-full"
							}, null, 8, [
								"modelValue",
								"onUpdate:modelValue",
								"items"
							])]),
							_: 1
						})
					])];
				}),
				footer: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
					if (_push) {
						_push(`<div class="flex justify-end gap-2 w-full"${_scopeId}>`);
						_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
							color: "neutral",
							variant: "ghost",
							label: "Cancel",
							onClick: ($event) => createOpen.value = false
						}, null, _parent, _scopeId));
						_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
							label: "Create",
							onClick: doCreate
						}, null, _parent, _scopeId));
						_push(`</div>`);
					} else return [(0, vue_exports.createVNode)("div", { class: "flex justify-end gap-2 w-full" }, [(0, vue_exports.createVNode)(_sfc_main$8, {
						color: "neutral",
						variant: "ghost",
						label: "Cancel",
						onClick: ($event) => createOpen.value = false
					}, null, 8, ["onClick"]), (0, vue_exports.createVNode)(_sfc_main$8, {
						label: "Create",
						onClick: doCreate
					})])];
				}),
				_: 1
			}, _parent));
			_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$3, {
				open: (0, vue_exports.unref)(editOpen),
				"onUpdate:open": ($event) => (0, vue_exports.isRef)(editOpen) ? editOpen.value = $event : null,
				title: `Edit group: ${(0, vue_exports.unref)(eTarget)?.name ?? ""}`
			}, {
				body: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
					if (_push) {
						_push(`<div class="space-y-3"${_scopeId}>`);
						if ((0, vue_exports.unref)(eError)) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main, {
							color: "error",
							variant: "subtle",
							title: (0, vue_exports.unref)(eError)
						}, null, _parent, _scopeId));
						else _push(`<!---->`);
						_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$1$1, { label: "Name" }, {
							default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
								if (_push) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$2$1, {
									modelValue: (0, vue_exports.unref)(eForm).name,
									"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(eForm).name = $event,
									class: "w-full"
								}, null, _parent, _scopeId));
								else return [(0, vue_exports.createVNode)(_sfc_main$2$1, {
									modelValue: (0, vue_exports.unref)(eForm).name,
									"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(eForm).name = $event,
									class: "w-full"
								}, null, 8, ["modelValue", "onUpdate:modelValue"])];
							}),
							_: 1
						}, _parent, _scopeId));
						_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$1$1, { label: "Members" }, {
							default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
								if (_push) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$4, {
									modelValue: (0, vue_exports.unref)(eForm).memberIds,
									"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(eForm).memberIds = $event,
									items: (0, vue_exports.unref)(userItems),
									"value-key": "value",
									"label-key": "label",
									multiple: "",
									class: "w-full"
								}, null, _parent, _scopeId));
								else return [(0, vue_exports.createVNode)(_sfc_main$4, {
									modelValue: (0, vue_exports.unref)(eForm).memberIds,
									"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(eForm).memberIds = $event,
									items: (0, vue_exports.unref)(userItems),
									"value-key": "value",
									"label-key": "label",
									multiple: "",
									class: "w-full"
								}, null, 8, [
									"modelValue",
									"onUpdate:modelValue",
									"items"
								])];
							}),
							_: 1
						}, _parent, _scopeId));
						_push(`</div>`);
					} else return [(0, vue_exports.createVNode)("div", { class: "space-y-3" }, [
						(0, vue_exports.unref)(eError) ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)(_sfc_main, {
							key: 0,
							color: "error",
							variant: "subtle",
							title: (0, vue_exports.unref)(eError)
						}, null, 8, ["title"])) : (0, vue_exports.createCommentVNode)("", true),
						(0, vue_exports.createVNode)(_sfc_main$1$1, { label: "Name" }, {
							default: (0, vue_exports.withCtx)(() => [(0, vue_exports.createVNode)(_sfc_main$2$1, {
								modelValue: (0, vue_exports.unref)(eForm).name,
								"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(eForm).name = $event,
								class: "w-full"
							}, null, 8, ["modelValue", "onUpdate:modelValue"])]),
							_: 1
						}),
						(0, vue_exports.createVNode)(_sfc_main$1$1, { label: "Members" }, {
							default: (0, vue_exports.withCtx)(() => [(0, vue_exports.createVNode)(_sfc_main$4, {
								modelValue: (0, vue_exports.unref)(eForm).memberIds,
								"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(eForm).memberIds = $event,
								items: (0, vue_exports.unref)(userItems),
								"value-key": "value",
								"label-key": "label",
								multiple: "",
								class: "w-full"
							}, null, 8, [
								"modelValue",
								"onUpdate:modelValue",
								"items"
							])]),
							_: 1
						})
					])];
				}),
				footer: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
					if (_push) {
						_push(`<div class="flex justify-end gap-2 w-full"${_scopeId}>`);
						_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
							color: "neutral",
							variant: "ghost",
							label: "Cancel",
							onClick: ($event) => editOpen.value = false
						}, null, _parent, _scopeId));
						_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
							label: "Save",
							onClick: doEdit
						}, null, _parent, _scopeId));
						_push(`</div>`);
					} else return [(0, vue_exports.createVNode)("div", { class: "flex justify-end gap-2 w-full" }, [(0, vue_exports.createVNode)(_sfc_main$8, {
						color: "neutral",
						variant: "ghost",
						label: "Cancel",
						onClick: ($event) => editOpen.value = false
					}, null, 8, ["onClick"]), (0, vue_exports.createVNode)(_sfc_main$8, {
						label: "Save",
						onClick: doEdit
					})])];
				}),
				_: 1
			}, _parent));
			_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$3, {
				open: (0, vue_exports.unref)(delOpen),
				"onUpdate:open": ($event) => (0, vue_exports.isRef)(delOpen) ? delOpen.value = $event : null,
				title: "Delete group"
			}, {
				body: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
					if (_push) _push(`<p class="text-sm"${_scopeId}>Delete <span class="font-medium"${_scopeId}>${(0, server_renderer_exports.ssrInterpolate)((0, vue_exports.unref)(delTarget)?.name)}</span>? Visibility rules that only targeted this group will be removed.</p>`);
					else return [(0, vue_exports.createVNode)("p", { class: "text-sm" }, [
						(0, vue_exports.createTextVNode)("Delete "),
						(0, vue_exports.createVNode)("span", { class: "font-medium" }, (0, vue_exports.toDisplayString)((0, vue_exports.unref)(delTarget)?.name), 1),
						(0, vue_exports.createTextVNode)("? Visibility rules that only targeted this group will be removed.")
					])];
				}),
				footer: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
					if (_push) {
						_push(`<div class="flex justify-end gap-2 w-full"${_scopeId}>`);
						_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
							color: "neutral",
							variant: "ghost",
							label: "Cancel",
							onClick: ($event) => delOpen.value = false
						}, null, _parent, _scopeId));
						_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
							color: "error",
							label: "Delete",
							onClick: doDelete
						}, null, _parent, _scopeId));
						_push(`</div>`);
					} else return [(0, vue_exports.createVNode)("div", { class: "flex justify-end gap-2 w-full" }, [(0, vue_exports.createVNode)(_sfc_main$8, {
						color: "neutral",
						variant: "ghost",
						label: "Cancel",
						onClick: ($event) => delOpen.value = false
					}, null, 8, ["onClick"]), (0, vue_exports.createVNode)(_sfc_main$8, {
						color: "error",
						label: "Delete",
						onClick: doDelete
					})])];
				}),
				_: 1
			}, _parent));
			_push(`</div>`);
		};
	}
});
// app/pages/admin/groups.vue
var _sfc_setup = groups_vue_vue_type_script_setup_true_lang_default.setup;
groups_vue_vue_type_script_setup_true_lang_default.setup = (props, ctx) => {
	const ssrContext = (0, vue_exports.useSSRContext)();
	(ssrContext.modules || (ssrContext.modules = /* @__PURE__ */ new Set())).add("pages/admin/groups.vue");
	return _sfc_setup ? _sfc_setup(props, ctx) : void 0;
};
var groups_default = groups_vue_vue_type_script_setup_true_lang_default;

export { groups_default as default };
//# sourceMappingURL=groups-BSk2kzPL.mjs.map
