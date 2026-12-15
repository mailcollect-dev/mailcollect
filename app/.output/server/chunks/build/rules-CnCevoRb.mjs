import { v as vue_exports, f as useToast, s as server_renderer_exports, e as _sfc_main$8, a as ssrRenderList, r as renderList, g as apiFetch, h as errMessage } from '../virtual/entry.mjs';
import { _ as _sfc_main } from './Alert-BWMmgL1s.mjs';
import { _ as _sfc_main$1 } from './Skeleton-Boe6eoni.mjs';
import { E as EmptyState_default } from './EmptyState--b54MQF3.mjs';
import { _ as _sfc_main$2, a as _sfc_main$1$1 } from './Card-Bt5pEAU2.mjs';
import { _ as _sfc_main$3 } from './Badge-Dzoqiv7M.mjs';
import { _ as _sfc_main$4 } from './Switch-nK5zmHWY.mjs';
import { _ as _sfc_main$5 } from './Modal-BX0fuPCi.mjs';
import { _ as _sfc_main$6 } from './SelectMenu-DBWSLOtR.mjs';
import { C as ConditionGroupBuilder_default } from './ConditionGroupBuilder--jCm0M7u.mjs';
import { V as emptyGroup, X as describeGroup, Y as draftFromConditionGroup, Z as buildConditionGroup } from '../_/nitro.mjs';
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
import './VisuallyHiddenInput-Dcvm-_E8.mjs';
import './PopperArrow-DnpZyEJ1.mjs';
import './utils-DQReQ0ZG.mjs';
import 'node:crypto';
import 'unhead/server';
import '../_/vue.mjs';
import 'unhead/legacy';
import 'unhead/plugins';
import 'zod';
import 'node:events';
import '@iconify/utils';
import 'consola';

// app/pages/admin/rules.vue?vue&type=script&setup=true&lang.ts
var rules_vue_vue_type_script_setup_true_lang_default = /*@__PURE__*/ (0, vue_exports.defineComponent)({
	__name: "rules",
	__ssrInlineRender: true,
	setup(__props) {
		const toast = useToast();
		const rules = (0, vue_exports.ref)([]);
		const users = (0, vue_exports.ref)([]);
		const groups = (0, vue_exports.ref)([]);
		const unmatched = (0, vue_exports.ref)(null);
		const loading = (0, vue_exports.ref)(true);
		const error = (0, vue_exports.ref)("");
		async function load() {
			loading.value = true;
			error.value = "";
			try {
				const [r, u, g, um] = await Promise.all([
					apiFetch("/api/v1/admin/rules"),
					apiFetch("/api/v1/admin/users"),
					apiFetch("/api/v1/admin/groups"),
					apiFetch("/api/v1/admin/rules/unmatched")
				]);
				rules.value = r;
				users.value = u;
				groups.value = g;
				unmatched.value = um;
			} catch (e) {
				error.value = errMessage(e);
			} finally {
				loading.value = false;
			}
		}
		function targetLabel(t) {
			if (t.kind === "anonymous") return "anonymous";
			if (t.kind === "user") return `user: ${users.value.find((u) => u.id === t.userId)?.email ?? t.userId}`;
			return `group: ${groups.value.find((g) => g.id === t.groupId)?.name ?? t.groupId}`;
		}
		const editOpen = (0, vue_exports.ref)(false);
		const editId = (0, vue_exports.ref)(null);
		const eKind = (0, vue_exports.ref)("allow");
		const eTargets = (0, vue_exports.ref)([{
			kind: "anonymous",
			targetId: ""
		}]);
		const eGroup = (0, vue_exports.ref)(emptyGroup());
		const eEnabled = (0, vue_exports.ref)(true);
		const eError = (0, vue_exports.ref)("");
		const targetKindItems = [
			{
				value: "anonymous",
				label: "Anonymous"
			},
			{
				value: "user",
				label: "User"
			},
			{
				value: "group",
				label: "Group"
			}
		];
		function targetValueItems(kind) {
			if (kind === "anonymous") return [{
				value: "anonymous",
				label: "the shared anonymous identity"
			}];
			if (kind === "user") return users.value.map((u) => ({
				value: u.id,
				label: u.email
			}));
			return groups.value.map((g) => ({
				value: g.id,
				label: g.name
			}));
		}
		function startCreate() {
			editId.value = null;
			eKind.value = "allow";
			eTargets.value = [{
				kind: "anonymous",
				targetId: ""
			}];
			eGroup.value = emptyGroup();
			eEnabled.value = true;
			eError.value = "";
			editOpen.value = true;
		}
		function startEdit(r) {
			editId.value = r.id;
			eKind.value = r.kind;
			eTargets.value = r.targets.map((t) => t.kind === "anonymous" ? {
				kind: "anonymous",
				targetId: "anonymous"
			} : t.kind === "user" ? {
				kind: "user",
				targetId: t.userId
			} : {
				kind: "group",
				targetId: t.groupId
			});
			eGroup.value = draftFromConditionGroup(r.match);
			eEnabled.value = r.enabled;
			eError.value = "";
			editOpen.value = true;
		}
		async function save() {
			eError.value = "";
			const built = buildConditionGroup(eGroup.value);
			if (!built.ok) {
				eError.value = built.errors.join("; ");
				return;
			}
			const targets = [];
			for (const t of eTargets.value) if (t.kind === "anonymous") targets.push({ kind: "anonymous" });
			else if (t.kind === "user") {
				if (!t.targetId) {
					eError.value = "Pick a target user";
					return;
				}
				targets.push({
					kind: "user",
					userId: t.targetId
				});
			} else {
				if (!t.targetId) {
					eError.value = "Pick a target group";
					return;
				}
				targets.push({
					kind: "group",
					groupId: t.targetId
				});
			}
			try {
				const body = {
					kind: eKind.value,
					targets,
					match: built.group,
					enabled: eEnabled.value
				};
				if (editId.value) await apiFetch(`/api/v1/admin/rules/${editId.value}`, {
					method: "PATCH",
					body
				});
				else await apiFetch("/api/v1/admin/rules", {
					method: "POST",
					body
				});
				toast.add({
					title: "Rule saved — visibility is recomputed at query time",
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
				await apiFetch(`/api/v1/admin/rules/${delTarget.value.id}`, { method: "DELETE" });
				toast.add({
					title: "Rule deleted",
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
		async function toggleEnabled(r) {
			try {
				await apiFetch(`/api/v1/admin/rules/${r.id}`, {
					method: "PATCH",
					body: { enabled: !r.enabled }
				});
				await load();
			} catch (e) {
				toast.add({
					title: "Toggle failed",
					description: errMessage(e),
					color: "error"
				});
			}
		}
		return (_ctx, _push, _parent, _attrs) => {
			_push(`<div${(0, server_renderer_exports.ssrRenderAttrs)((0, vue_exports.mergeProps)({ class: "max-w-4xl mx-auto p-4 pb-16" }, _attrs))}><div class="flex items-center justify-between mb-4"><h1 class="text-xl font-semibold">Visibility rules</h1>`);
			_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
				icon: "i-lucide-plus",
				label: "New rule",
				onClick: startCreate
			}, null, _parent));
			_push(`</div>`);
			_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main, {
				color: "info",
				variant: "subtle",
				icon: "i-lucide-scale",
				title: "Deny always wins",
				description: "If any matching deny rule covers a target, the message is hidden for it — regardless of rule order or specificity. Messages that match no rule at all are visible to admins only.",
				class: "mb-4"
			}, null, _parent));
			if ((0, vue_exports.unref)(unmatched) && (0, vue_exports.unref)(unmatched).shown && (0, vue_exports.unref)(unmatched).count > 0) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main, {
				color: "warning",
				variant: "subtle",
				icon: "i-lucide-file-question",
				title: `${(0, vue_exports.unref)(unmatched).count} message(s) match no rule`,
				description: "These are visible to admins only right now. Non-admin users exist on this instance.",
				class: "mb-4"
			}, null, _parent));
			else _push(`<!---->`);
			if ((0, vue_exports.unref)(error)) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main, {
				color: "error",
				variant: "subtle",
				icon: "i-lucide-triangle-alert",
				title: "Could not load rules",
				description: (0, vue_exports.unref)(error),
				class: "mb-3"
			}, null, _parent));
			else _push(`<!---->`);
			if ((0, vue_exports.unref)(loading)) {
				_push(`<div class="space-y-3"><!--[-->`);
				ssrRenderList(3, (i) => {
					_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$1, {
						key: i,
						class: "h-28 w-full rounded-lg"
					}, null, _parent));
				});
				_push(`<!--]--></div>`);
			} else if (!(0, vue_exports.unref)(rules).length) _push((0, server_renderer_exports.ssrRenderComponent)(EmptyState_default, {
				icon: "i-lucide-shield",
				color: "neutral",
				title: "No rules",
				description: "Without rules, only admins see messages."
			}, null, _parent));
			else {
				_push(`<div class="space-y-3"><!--[-->`);
				ssrRenderList((0, vue_exports.unref)(rules), (r) => {
					_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$2, { key: r.id }, {
						default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
							if (_push) {
								_push(`<div class="flex flex-wrap items-start gap-3"${_scopeId}><div class="flex-1 min-w-0"${_scopeId}><div class="flex items-center gap-2 flex-wrap"${_scopeId}>`);
								_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$3, {
									color: r.kind === "allow" ? "success" : "error",
									variant: "subtle"
								}, {
									default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
										if (_push) _push(`${(0, server_renderer_exports.ssrInterpolate)(r.kind.toUpperCase())}`);
										else return [(0, vue_exports.createTextVNode)((0, vue_exports.toDisplayString)(r.kind.toUpperCase()), 1)];
									}),
									_: 2
								}, _parent, _scopeId));
								_push(`<span class="text-sm text-dimmed font-mono truncate"${_scopeId}>${(0, server_renderer_exports.ssrInterpolate)(r.id)}</span>`);
								if (r.id === "rule_seed_allow_all") _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$3, {
									color: "warning",
									variant: "subtle",
									size: "sm"
								}, {
									default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
										if (_push) _push(`bootstrap seed`);
										else return [(0, vue_exports.createTextVNode)("bootstrap seed")];
									}),
									_: 2
								}, _parent, _scopeId));
								else _push(`<!---->`);
								_push(`</div><div class="text-sm mt-2"${_scopeId}>When <span class="font-medium"${_scopeId}>${(0, server_renderer_exports.ssrInterpolate)((0, vue_exports.unref)(describeGroup)((0, vue_exports.unref)(draftFromConditionGroup)(r.match)))}</span></div><div class="text-xs text-dimmed mt-1"${_scopeId}> → ${(0, server_renderer_exports.ssrInterpolate)(r.targets.map(targetLabel).join(", "))}</div></div><div class="flex items-center gap-2 shrink-0"${_scopeId}>`);
								_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$4, {
									size: "sm",
									"model-value": r.enabled,
									"aria-label": "Toggle rule",
									"onUpdate:modelValue": () => toggleEnabled(r)
								}, null, _parent, _scopeId));
								_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
									size: "xs",
									variant: "ghost",
									color: "neutral",
									icon: "i-lucide-pencil",
									"aria-label": "Edit rule",
									onClick: ($event) => startEdit(r)
								}, null, _parent, _scopeId));
								_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
									size: "xs",
									variant: "ghost",
									color: "error",
									icon: "i-lucide-trash-2",
									"aria-label": "Delete rule",
									onClick: ($event) => {
										delTarget.value = r;
										delOpen.value = true;
									}
								}, null, _parent, _scopeId));
								_push(`</div></div>`);
							} else return [(0, vue_exports.createVNode)("div", { class: "flex flex-wrap items-start gap-3" }, [(0, vue_exports.createVNode)("div", { class: "flex-1 min-w-0" }, [
								(0, vue_exports.createVNode)("div", { class: "flex items-center gap-2 flex-wrap" }, [
									(0, vue_exports.createVNode)(_sfc_main$3, {
										color: r.kind === "allow" ? "success" : "error",
										variant: "subtle"
									}, {
										default: (0, vue_exports.withCtx)(() => [(0, vue_exports.createTextVNode)((0, vue_exports.toDisplayString)(r.kind.toUpperCase()), 1)]),
										_: 2
									}, 1032, ["color"]),
									(0, vue_exports.createVNode)("span", { class: "text-sm text-dimmed font-mono truncate" }, (0, vue_exports.toDisplayString)(r.id), 1),
									r.id === "rule_seed_allow_all" ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)(_sfc_main$3, {
										key: 0,
										color: "warning",
										variant: "subtle",
										size: "sm"
									}, {
										default: (0, vue_exports.withCtx)(() => [(0, vue_exports.createTextVNode)("bootstrap seed")]),
										_: 1
									})) : (0, vue_exports.createCommentVNode)("", true)
								]),
								(0, vue_exports.createVNode)("div", { class: "text-sm mt-2" }, [(0, vue_exports.createTextVNode)("When "), (0, vue_exports.createVNode)("span", { class: "font-medium" }, (0, vue_exports.toDisplayString)((0, vue_exports.unref)(describeGroup)((0, vue_exports.unref)(draftFromConditionGroup)(r.match))), 1)]),
								(0, vue_exports.createVNode)("div", { class: "text-xs text-dimmed mt-1" }, " → " + (0, vue_exports.toDisplayString)(r.targets.map(targetLabel).join(", ")), 1)
							]), (0, vue_exports.createVNode)("div", { class: "flex items-center gap-2 shrink-0" }, [
								(0, vue_exports.createVNode)(_sfc_main$4, {
									size: "sm",
									"model-value": r.enabled,
									"aria-label": "Toggle rule",
									"onUpdate:modelValue": () => toggleEnabled(r)
								}, null, 8, ["model-value", "onUpdate:modelValue"]),
								(0, vue_exports.createVNode)(_sfc_main$8, {
									size: "xs",
									variant: "ghost",
									color: "neutral",
									icon: "i-lucide-pencil",
									"aria-label": "Edit rule",
									onClick: ($event) => startEdit(r)
								}, null, 8, ["onClick"]),
								(0, vue_exports.createVNode)(_sfc_main$8, {
									size: "xs",
									variant: "ghost",
									color: "error",
									icon: "i-lucide-trash-2",
									"aria-label": "Delete rule",
									onClick: ($event) => {
										delTarget.value = r;
										delOpen.value = true;
									}
								}, null, 8, ["onClick"])
							])])];
						}),
						_: 2
					}, _parent));
				});
				_push(`<!--]--></div>`);
			}
			_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$5, {
				open: (0, vue_exports.unref)(editOpen),
				"onUpdate:open": ($event) => (0, vue_exports.isRef)(editOpen) ? editOpen.value = $event : null,
				title: (0, vue_exports.unref)(editId) ? "Edit rule" : "New visibility rule",
				ui: { content: "max-w-2xl" }
			}, {
				body: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
					if (_push) {
						_push(`<div class="space-y-4"${_scopeId}>`);
						if ((0, vue_exports.unref)(eError)) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main, {
							color: "error",
							variant: "subtle",
							title: (0, vue_exports.unref)(eError)
						}, null, _parent, _scopeId));
						else _push(`<!---->`);
						_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$1$1, { label: "Effect" }, {
							default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
								if (_push) {
									_push(`<div class="flex gap-2"${_scopeId}>`);
									_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
										size: "sm",
										variant: (0, vue_exports.unref)(eKind) === "allow" ? "solid" : "outline",
										color: (0, vue_exports.unref)(eKind) === "allow" ? "success" : "neutral",
										label: "Allow",
										onClick: ($event) => eKind.value = "allow"
									}, null, _parent, _scopeId));
									_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
										size: "sm",
										variant: (0, vue_exports.unref)(eKind) === "deny" ? "solid" : "outline",
										color: (0, vue_exports.unref)(eKind) === "deny" ? "error" : "neutral",
										label: "Deny",
										onClick: ($event) => eKind.value = "deny"
									}, null, _parent, _scopeId));
									_push(`</div>`);
								} else return [(0, vue_exports.createVNode)("div", { class: "flex gap-2" }, [(0, vue_exports.createVNode)(_sfc_main$8, {
									size: "sm",
									variant: (0, vue_exports.unref)(eKind) === "allow" ? "solid" : "outline",
									color: (0, vue_exports.unref)(eKind) === "allow" ? "success" : "neutral",
									label: "Allow",
									onClick: ($event) => eKind.value = "allow"
								}, null, 8, [
									"variant",
									"color",
									"onClick"
								]), (0, vue_exports.createVNode)(_sfc_main$8, {
									size: "sm",
									variant: (0, vue_exports.unref)(eKind) === "deny" ? "solid" : "outline",
									color: (0, vue_exports.unref)(eKind) === "deny" ? "error" : "neutral",
									label: "Deny",
									onClick: ($event) => eKind.value = "deny"
								}, null, 8, [
									"variant",
									"color",
									"onClick"
								])])];
							}),
							_: 1
						}, _parent, _scopeId));
						_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$1$1, { label: "Visible to (targets)" }, {
							default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
								if (_push) {
									_push(`<div class="space-y-2"${_scopeId}><!--[-->`);
									ssrRenderList((0, vue_exports.unref)(eTargets), (t, i) => {
										_push(`<div class="flex gap-2 items-center"${_scopeId}>`);
										_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$6, {
											"model-value": t.kind,
											items: targetKindItems,
											"value-key": "value",
											"label-key": "label",
											size: "sm",
											class: "w-28",
											"onUpdate:modelValue": (v) => {
												t.kind = v;
												t.targetId = "";
											}
										}, null, _parent, _scopeId));
										if (t.kind !== "anonymous") _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$6, {
											"model-value": t.targetId,
											items: targetValueItems(t.kind),
											"value-key": "value",
											"label-key": "label",
											size: "sm",
											class: "flex-1",
											placeholder: "Pick target…",
											"onUpdate:modelValue": (v) => {
												t.targetId = v;
											}
										}, null, _parent, _scopeId));
										else _push(`<span class="text-xs text-dimmed flex-1"${_scopeId}>shared anonymous identity</span>`);
										_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
											icon: "i-lucide-x",
											size: "xs",
											variant: "ghost",
											color: "neutral",
											"aria-label": "Remove target",
											disabled: (0, vue_exports.unref)(eTargets).length <= 1,
											onClick: ($event) => eTargets.value = (0, vue_exports.unref)(eTargets).filter((_, j) => j !== i)
										}, null, _parent, _scopeId));
										_push(`</div>`);
									});
									_push(`<!--]-->`);
									_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
										icon: "i-lucide-plus",
										size: "xs",
										variant: "outline",
										color: "neutral",
										label: "Add target",
										onClick: ($event) => eTargets.value = [...(0, vue_exports.unref)(eTargets), {
											kind: "user",
											targetId: ""
										}]
									}, null, _parent, _scopeId));
									_push(`</div>`);
								} else return [(0, vue_exports.createVNode)("div", { class: "space-y-2" }, [((0, vue_exports.openBlock)(true), (0, vue_exports.createBlock)(vue_exports.Fragment, null, renderList((0, vue_exports.unref)(eTargets), (t, i) => {
									return (0, vue_exports.openBlock)(), (0, vue_exports.createBlock)("div", {
										key: i,
										class: "flex gap-2 items-center"
									}, [
										(0, vue_exports.createVNode)(_sfc_main$6, {
											"model-value": t.kind,
											items: targetKindItems,
											"value-key": "value",
											"label-key": "label",
											size: "sm",
											class: "w-28",
											"onUpdate:modelValue": (v) => {
												t.kind = v;
												t.targetId = "";
											}
										}, null, 8, ["model-value", "onUpdate:modelValue"]),
										t.kind !== "anonymous" ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)(_sfc_main$6, {
											key: 0,
											"model-value": t.targetId,
											items: targetValueItems(t.kind),
											"value-key": "value",
											"label-key": "label",
											size: "sm",
											class: "flex-1",
											placeholder: "Pick target…",
											"onUpdate:modelValue": (v) => {
												t.targetId = v;
											}
										}, null, 8, [
											"model-value",
											"items",
											"onUpdate:modelValue"
										])) : ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)("span", {
											key: 1,
											class: "text-xs text-dimmed flex-1"
										}, "shared anonymous identity")),
										(0, vue_exports.createVNode)(_sfc_main$8, {
											icon: "i-lucide-x",
											size: "xs",
											variant: "ghost",
											color: "neutral",
											"aria-label": "Remove target",
											disabled: (0, vue_exports.unref)(eTargets).length <= 1,
											onClick: ($event) => eTargets.value = (0, vue_exports.unref)(eTargets).filter((_, j) => j !== i)
										}, null, 8, ["disabled", "onClick"])
									]);
								}), 128)), (0, vue_exports.createVNode)(_sfc_main$8, {
									icon: "i-lucide-plus",
									size: "xs",
									variant: "outline",
									color: "neutral",
									label: "Add target",
									onClick: ($event) => eTargets.value = [...(0, vue_exports.unref)(eTargets), {
										kind: "user",
										targetId: ""
									}]
								}, null, 8, ["onClick"])])];
							}),
							_: 1
						}, _parent, _scopeId));
						_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$1$1, { label: "Match condition" }, {
							default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
								if (_push) _push((0, server_renderer_exports.ssrRenderComponent)(ConditionGroupBuilder_default, {
									modelValue: (0, vue_exports.unref)(eGroup),
									"onUpdate:modelValue": ($event) => (0, vue_exports.isRef)(eGroup) ? eGroup.value = $event : null
								}, null, _parent, _scopeId));
								else return [(0, vue_exports.createVNode)(ConditionGroupBuilder_default, {
									modelValue: (0, vue_exports.unref)(eGroup),
									"onUpdate:modelValue": ($event) => (0, vue_exports.isRef)(eGroup) ? eGroup.value = $event : null
								}, null, 8, ["modelValue", "onUpdate:modelValue"])];
							}),
							_: 1
						}, _parent, _scopeId));
						_push(`<div class="flex items-center gap-2"${_scopeId}>`);
						_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$4, {
							modelValue: (0, vue_exports.unref)(eEnabled),
							"onUpdate:modelValue": ($event) => (0, vue_exports.isRef)(eEnabled) ? eEnabled.value = $event : null
						}, null, _parent, _scopeId));
						_push(`<span class="text-sm"${_scopeId}>Enabled</span></div></div>`);
					} else return [(0, vue_exports.createVNode)("div", { class: "space-y-4" }, [
						(0, vue_exports.unref)(eError) ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)(_sfc_main, {
							key: 0,
							color: "error",
							variant: "subtle",
							title: (0, vue_exports.unref)(eError)
						}, null, 8, ["title"])) : (0, vue_exports.createCommentVNode)("", true),
						(0, vue_exports.createVNode)(_sfc_main$1$1, { label: "Effect" }, {
							default: (0, vue_exports.withCtx)(() => [(0, vue_exports.createVNode)("div", { class: "flex gap-2" }, [(0, vue_exports.createVNode)(_sfc_main$8, {
								size: "sm",
								variant: (0, vue_exports.unref)(eKind) === "allow" ? "solid" : "outline",
								color: (0, vue_exports.unref)(eKind) === "allow" ? "success" : "neutral",
								label: "Allow",
								onClick: ($event) => eKind.value = "allow"
							}, null, 8, [
								"variant",
								"color",
								"onClick"
							]), (0, vue_exports.createVNode)(_sfc_main$8, {
								size: "sm",
								variant: (0, vue_exports.unref)(eKind) === "deny" ? "solid" : "outline",
								color: (0, vue_exports.unref)(eKind) === "deny" ? "error" : "neutral",
								label: "Deny",
								onClick: ($event) => eKind.value = "deny"
							}, null, 8, [
								"variant",
								"color",
								"onClick"
							])])]),
							_: 1
						}),
						(0, vue_exports.createVNode)(_sfc_main$1$1, { label: "Visible to (targets)" }, {
							default: (0, vue_exports.withCtx)(() => [(0, vue_exports.createVNode)("div", { class: "space-y-2" }, [((0, vue_exports.openBlock)(true), (0, vue_exports.createBlock)(vue_exports.Fragment, null, renderList((0, vue_exports.unref)(eTargets), (t, i) => {
								return (0, vue_exports.openBlock)(), (0, vue_exports.createBlock)("div", {
									key: i,
									class: "flex gap-2 items-center"
								}, [
									(0, vue_exports.createVNode)(_sfc_main$6, {
										"model-value": t.kind,
										items: targetKindItems,
										"value-key": "value",
										"label-key": "label",
										size: "sm",
										class: "w-28",
										"onUpdate:modelValue": (v) => {
											t.kind = v;
											t.targetId = "";
										}
									}, null, 8, ["model-value", "onUpdate:modelValue"]),
									t.kind !== "anonymous" ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)(_sfc_main$6, {
										key: 0,
										"model-value": t.targetId,
										items: targetValueItems(t.kind),
										"value-key": "value",
										"label-key": "label",
										size: "sm",
										class: "flex-1",
										placeholder: "Pick target…",
										"onUpdate:modelValue": (v) => {
											t.targetId = v;
										}
									}, null, 8, [
										"model-value",
										"items",
										"onUpdate:modelValue"
									])) : ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)("span", {
										key: 1,
										class: "text-xs text-dimmed flex-1"
									}, "shared anonymous identity")),
									(0, vue_exports.createVNode)(_sfc_main$8, {
										icon: "i-lucide-x",
										size: "xs",
										variant: "ghost",
										color: "neutral",
										"aria-label": "Remove target",
										disabled: (0, vue_exports.unref)(eTargets).length <= 1,
										onClick: ($event) => eTargets.value = (0, vue_exports.unref)(eTargets).filter((_, j) => j !== i)
									}, null, 8, ["disabled", "onClick"])
								]);
							}), 128)), (0, vue_exports.createVNode)(_sfc_main$8, {
								icon: "i-lucide-plus",
								size: "xs",
								variant: "outline",
								color: "neutral",
								label: "Add target",
								onClick: ($event) => eTargets.value = [...(0, vue_exports.unref)(eTargets), {
									kind: "user",
									targetId: ""
								}]
							}, null, 8, ["onClick"])])]),
							_: 1
						}),
						(0, vue_exports.createVNode)(_sfc_main$1$1, { label: "Match condition" }, {
							default: (0, vue_exports.withCtx)(() => [(0, vue_exports.createVNode)(ConditionGroupBuilder_default, {
								modelValue: (0, vue_exports.unref)(eGroup),
								"onUpdate:modelValue": ($event) => (0, vue_exports.isRef)(eGroup) ? eGroup.value = $event : null
							}, null, 8, ["modelValue", "onUpdate:modelValue"])]),
							_: 1
						}),
						(0, vue_exports.createVNode)("div", { class: "flex items-center gap-2" }, [(0, vue_exports.createVNode)(_sfc_main$4, {
							modelValue: (0, vue_exports.unref)(eEnabled),
							"onUpdate:modelValue": ($event) => (0, vue_exports.isRef)(eEnabled) ? eEnabled.value = $event : null
						}, null, 8, ["modelValue", "onUpdate:modelValue"]), (0, vue_exports.createVNode)("span", { class: "text-sm" }, "Enabled")])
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
							label: "Save rule",
							onClick: save
						}, null, _parent, _scopeId));
						_push(`</div>`);
					} else return [(0, vue_exports.createVNode)("div", { class: "flex justify-end gap-2 w-full" }, [(0, vue_exports.createVNode)(_sfc_main$8, {
						color: "neutral",
						variant: "ghost",
						label: "Cancel",
						onClick: ($event) => editOpen.value = false
					}, null, 8, ["onClick"]), (0, vue_exports.createVNode)(_sfc_main$8, {
						label: "Save rule",
						onClick: save
					})])];
				}),
				_: 1
			}, _parent));
			_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$5, {
				open: (0, vue_exports.unref)(delOpen),
				"onUpdate:open": ($event) => (0, vue_exports.isRef)(delOpen) ? delOpen.value = $event : null,
				title: "Delete rule"
			}, {
				body: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
					if (_push) _push(`<p class="text-sm"${_scopeId}> Delete rule <span class="font-mono font-medium"${_scopeId}>${(0, server_renderer_exports.ssrInterpolate)((0, vue_exports.unref)(delTarget)?.id)}</span>? Visibility is re-evaluated immediately at query time. </p>`);
					else return [(0, vue_exports.createVNode)("p", { class: "text-sm" }, [
						(0, vue_exports.createTextVNode)(" Delete rule "),
						(0, vue_exports.createVNode)("span", { class: "font-mono font-medium" }, (0, vue_exports.toDisplayString)((0, vue_exports.unref)(delTarget)?.id), 1),
						(0, vue_exports.createTextVNode)("? Visibility is re-evaluated immediately at query time. ")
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
// app/pages/admin/rules.vue
var _sfc_setup = rules_vue_vue_type_script_setup_true_lang_default.setup;
rules_vue_vue_type_script_setup_true_lang_default.setup = (props, ctx) => {
	const ssrContext = (0, vue_exports.useSSRContext)();
	(ssrContext.modules || (ssrContext.modules = /* @__PURE__ */ new Set())).add("pages/admin/rules.vue");
	return _sfc_setup ? _sfc_setup(props, ctx) : void 0;
};
var rules_default = rules_vue_vue_type_script_setup_true_lang_default;

export { rules_default as default };
//# sourceMappingURL=rules-CnCevoRb.mjs.map
