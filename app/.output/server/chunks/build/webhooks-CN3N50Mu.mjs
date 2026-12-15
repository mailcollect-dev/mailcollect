import { v as vue_exports, f as useToast, s as server_renderer_exports, e as _sfc_main$8, a as ssrRenderList, r as renderList, g as apiFetch, h as errMessage } from '../virtual/entry.mjs';
import { _ as _sfc_main } from './Alert-BWMmgL1s.mjs';
import { _ as _sfc_main$1 } from './Skeleton-Boe6eoni.mjs';
import { E as EmptyState_default } from './EmptyState--b54MQF3.mjs';
import { _ as _sfc_main$2, a as _sfc_main$1$1, b as _sfc_main$2$1 } from './Card-Bt5pEAU2.mjs';
import { _ as _sfc_main$3 } from './Badge-Dzoqiv7M.mjs';
import { _ as _sfc_main$4 } from './Switch-nK5zmHWY.mjs';
import { _ as _sfc_main$5 } from './Slideover-D-x5PUsT.mjs';
import { _ as _sfc_main$6 } from './Modal-BX0fuPCi.mjs';
import { _ as _sfc_main$7 } from './Select-CiXQ8DSS.mjs';
import { _ as _sfc_main$9 } from './SelectMenu-DBWSLOtR.mjs';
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
import './VisuallyHiddenInput-Dcvm-_E8.mjs';
import './PopperArrow-DnpZyEJ1.mjs';
import './useFocusGuards-BhRMyKs2.mjs';
import './utils-DQReQ0ZG.mjs';

// app/pages/admin/webhooks.vue?vue&type=script&setup=true&lang.ts
var webhooks_vue_vue_type_script_setup_true_lang_default = /*@__PURE__*/ (0, vue_exports.defineComponent)({
	__name: "webhooks",
	__ssrInlineRender: true,
	setup(__props) {
		const toast = useToast();
		const webhooks = (0, vue_exports.ref)([]);
		const rules = (0, vue_exports.ref)([]);
		const users = (0, vue_exports.ref)([]);
		const groups = (0, vue_exports.ref)([]);
		const loading = (0, vue_exports.ref)(true);
		const error = (0, vue_exports.ref)("");
		async function load() {
			loading.value = true;
			error.value = "";
			try {
				const [w, r, u, g] = await Promise.all([
					apiFetch("/api/v1/admin/webhooks"),
					apiFetch("/api/v1/admin/rules"),
					apiFetch("/api/v1/admin/users"),
					apiFetch("/api/v1/admin/groups")
				]);
				webhooks.value = w;
				rules.value = r;
				users.value = u;
				groups.value = g;
			} catch (e) {
				error.value = errMessage(e);
			} finally {
				loading.value = false;
			}
		}
		const kindItems = [
			{
				value: "rule",
				label: "Visibility rule"
			},
			{
				value: "anonymous",
				label: "Anonymous context"
			},
			{
				value: "user",
				label: "Named user"
			},
			{
				value: "group",
				label: "User group"
			}
		];
		const targetItems = (0, vue_exports.computed)(() => {
			switch (cForm.boundKind) {
				case "rule": return rules.value.map((r) => ({
					value: r.id,
					label: `${r.id} (${r.kind})`
				}));
				case "user": return users.value.map((u) => ({
					value: u.id,
					label: u.email
				}));
				case "group": return groups.value.map((g) => ({
					value: g.id,
					label: g.name
				}));
				default: return [];
			}
		});
		function buildTarget() {
			switch (cForm.boundKind) {
				case "rule": return {
					kind: "rule",
					ruleId: cForm.boundId
				};
				case "user": return {
					kind: "user",
					userId: cForm.boundId
				};
				case "group": return {
					kind: "group",
					groupId: cForm.boundId
				};
				default: return { kind: "anonymous" };
			}
		}
		function boundLabel(t) {
			switch (t.kind) {
				case "rule": return `rule → ${t.ruleId}`;
				case "user": return `user → ${users.value.find((u) => u.id === t.userId)?.email ?? t.userId}`;
				case "group": return `group → ${groups.value.find((g) => g.id === t.groupId)?.name ?? t.groupId}`;
				default: return "anonymous context";
			}
		}
		const drawerOpen = (0, vue_exports.ref)(false);
		const drawerW = (0, vue_exports.ref)(null);
		const deliveries = (0, vue_exports.ref)([]);
		const deliveriesLoading = (0, vue_exports.ref)(false);
		async function openDrawer(w) {
			drawerW.value = w;
			drawerOpen.value = true;
			deliveriesLoading.value = true;
			try {
				deliveries.value = await apiFetch(`/api/v1/admin/webhooks/${w.id}/deliveries`);
			} catch (e) {
				toast.add({
					title: "Could not load deliveries",
					description: errMessage(e),
					color: "error"
				});
				deliveries.value = [];
			} finally {
				deliveriesLoading.value = false;
			}
		}
		(0, vue_exports.ref)({});
		const createOpen = (0, vue_exports.ref)(false);
		const cForm = (0, vue_exports.reactive)({
			url: "",
			secret: "",
			boundKind: "rule",
			boundId: "",
			attempts: 5,
			enabled: true
		});
		const cError = (0, vue_exports.ref)("");
		async function doCreate() {
			cError.value = "";
			try {
				await apiFetch("/api/v1/admin/webhooks", {
					method: "POST",
					body: {
						url: cForm.url,
						secret: cForm.secret || void 0,
						boundTarget: buildTarget(),
						attempts: cForm.attempts,
						enabled: cForm.enabled
					}
				});
				toast.add({
					title: "Webhook created",
					color: "success"
				});
				createOpen.value = false;
				Object.assign(cForm, {
					url: "",
					secret: "",
					boundKind: "rule",
					boundId: "",
					attempts: 5,
					enabled: true
				});
				await load();
			} catch (e) {
				cError.value = errMessage(e);
			}
		}
		async function toggleEnabled(w) {
			try {
				await apiFetch(`/api/v1/admin/webhooks/${w.id}`, {
					method: "PATCH",
					body: { enabled: !w.enabled }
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
		const delTarget = (0, vue_exports.ref)(null);
		const delOpen = (0, vue_exports.ref)(false);
		async function doDelete() {
			if (!delTarget.value) return;
			try {
				await apiFetch(`/api/v1/admin/webhooks/${delTarget.value.id}`, { method: "DELETE" });
				toast.add({
					title: "Webhook deleted",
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
			_push(`<div${(0, server_renderer_exports.ssrRenderAttrs)((0, vue_exports.mergeProps)({ class: "max-w-4xl mx-auto p-4 pb-16" }, _attrs))}><div class="flex items-center justify-between mb-4"><h1 class="text-xl font-semibold">Webhooks</h1>`);
			_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
				icon: "i-lucide-plus",
				label: "Add webhook",
				onClick: ($event) => createOpen.value = true
			}, null, _parent));
			_push(`</div><p class="text-sm text-muted mb-4"> Each webhook is bound to an explicit target (a visibility rule or a named user) and fires only for messages visible under that context. Delivery is at-least-once with retries. </p>`);
			if ((0, vue_exports.unref)(error)) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main, {
				color: "error",
				variant: "subtle",
				icon: "i-lucide-triangle-alert",
				title: "Could not load webhooks",
				description: (0, vue_exports.unref)(error),
				class: "mb-3"
			}, null, _parent));
			else _push(`<!---->`);
			if ((0, vue_exports.unref)(loading)) {
				_push(`<div class="space-y-2"><!--[-->`);
				ssrRenderList(3, (i) => {
					_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$1, {
						key: i,
						class: "h-16 w-full rounded-lg"
					}, null, _parent));
				});
				_push(`<!--]--></div>`);
			} else if (!(0, vue_exports.unref)(webhooks).length) _push((0, server_renderer_exports.ssrRenderComponent)(EmptyState_default, {
				icon: "i-lucide-webhook",
				color: "neutral",
				title: "No webhooks",
				description: "Configure a webhook to get HTTP notifications on new matching mail."
			}, null, _parent));
			else {
				_push(`<div class="space-y-2"><!--[-->`);
				ssrRenderList((0, vue_exports.unref)(webhooks), (w) => {
					_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$2, { key: w.id }, {
						default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
							if (_push) {
								_push(`<div class="flex flex-wrap items-center gap-3"${_scopeId}><div class="min-w-0 flex-1"${_scopeId}><div class="text-sm font-medium truncate"${_scopeId}>${(0, server_renderer_exports.ssrInterpolate)(w.url)}</div><div class="text-xs text-dimmed mt-0.5 font-mono"${_scopeId}>${(0, server_renderer_exports.ssrInterpolate)(boundLabel(w.boundTarget))}</div></div>`);
								if (w.secretSet) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$3, {
									color: "neutral",
									variant: "subtle",
									size: "sm"
								}, {
									default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
										if (_push) _push(`HMAC secret`);
										else return [(0, vue_exports.createTextVNode)("HMAC secret")];
									}),
									_: 2
								}, _parent, _scopeId));
								else _push(`<!---->`);
								_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$3, {
									color: "neutral",
									variant: "subtle",
									size: "sm",
									title: `max delivery attempts: ${w.attempts}`
								}, {
									default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
										if (_push) _push(`×${(0, server_renderer_exports.ssrInterpolate)(w.attempts)}`);
										else return [(0, vue_exports.createTextVNode)("×" + (0, vue_exports.toDisplayString)(w.attempts), 1)];
									}),
									_: 2
								}, _parent, _scopeId));
								_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$3, {
									color: w.enabled ? "success" : "neutral",
									variant: "subtle",
									size: "sm"
								}, {
									default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
										if (_push) _push(`${(0, server_renderer_exports.ssrInterpolate)(w.enabled ? "enabled" : "paused")}`);
										else return [(0, vue_exports.createTextVNode)((0, vue_exports.toDisplayString)(w.enabled ? "enabled" : "paused"), 1)];
									}),
									_: 2
								}, _parent, _scopeId));
								_push(`<div class="flex items-center gap-1 shrink-0"${_scopeId}>`);
								_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
									size: "xs",
									variant: "subtle",
									color: "neutral",
									icon: "i-lucide-list",
									label: "Deliveries",
									onClick: ($event) => openDrawer(w)
								}, null, _parent, _scopeId));
								_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$4, {
									size: "sm",
									"model-value": w.enabled,
									"aria-label": "Toggle webhook",
									"onUpdate:modelValue": () => toggleEnabled(w)
								}, null, _parent, _scopeId));
								_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
									size: "xs",
									variant: "ghost",
									color: "error",
									icon: "i-lucide-trash-2",
									"aria-label": "Delete webhook",
									onClick: ($event) => {
										delTarget.value = w;
										delOpen.value = true;
									}
								}, null, _parent, _scopeId));
								_push(`</div></div>`);
							} else return [(0, vue_exports.createVNode)("div", { class: "flex flex-wrap items-center gap-3" }, [
								(0, vue_exports.createVNode)("div", { class: "min-w-0 flex-1" }, [(0, vue_exports.createVNode)("div", { class: "text-sm font-medium truncate" }, (0, vue_exports.toDisplayString)(w.url), 1), (0, vue_exports.createVNode)("div", { class: "text-xs text-dimmed mt-0.5 font-mono" }, (0, vue_exports.toDisplayString)(boundLabel(w.boundTarget)), 1)]),
								w.secretSet ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)(_sfc_main$3, {
									key: 0,
									color: "neutral",
									variant: "subtle",
									size: "sm"
								}, {
									default: (0, vue_exports.withCtx)(() => [(0, vue_exports.createTextVNode)("HMAC secret")]),
									_: 1
								})) : (0, vue_exports.createCommentVNode)("", true),
								(0, vue_exports.createVNode)(_sfc_main$3, {
									color: "neutral",
									variant: "subtle",
									size: "sm",
									title: `max delivery attempts: ${w.attempts}`
								}, {
									default: (0, vue_exports.withCtx)(() => [(0, vue_exports.createTextVNode)("×" + (0, vue_exports.toDisplayString)(w.attempts), 1)]),
									_: 2
								}, 1032, ["title"]),
								(0, vue_exports.createVNode)(_sfc_main$3, {
									color: w.enabled ? "success" : "neutral",
									variant: "subtle",
									size: "sm"
								}, {
									default: (0, vue_exports.withCtx)(() => [(0, vue_exports.createTextVNode)((0, vue_exports.toDisplayString)(w.enabled ? "enabled" : "paused"), 1)]),
									_: 2
								}, 1032, ["color"]),
								(0, vue_exports.createVNode)("div", { class: "flex items-center gap-1 shrink-0" }, [
									(0, vue_exports.createVNode)(_sfc_main$8, {
										size: "xs",
										variant: "subtle",
										color: "neutral",
										icon: "i-lucide-list",
										label: "Deliveries",
										onClick: ($event) => openDrawer(w)
									}, null, 8, ["onClick"]),
									(0, vue_exports.createVNode)(_sfc_main$4, {
										size: "sm",
										"model-value": w.enabled,
										"aria-label": "Toggle webhook",
										"onUpdate:modelValue": () => toggleEnabled(w)
									}, null, 8, ["model-value", "onUpdate:modelValue"]),
									(0, vue_exports.createVNode)(_sfc_main$8, {
										size: "xs",
										variant: "ghost",
										color: "error",
										icon: "i-lucide-trash-2",
										"aria-label": "Delete webhook",
										onClick: ($event) => {
											delTarget.value = w;
											delOpen.value = true;
										}
									}, null, 8, ["onClick"])
								])
							])];
						}),
						_: 2
					}, _parent));
				});
				_push(`<!--]--></div>`);
			}
			_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$5, {
				open: (0, vue_exports.unref)(drawerOpen),
				"onUpdate:open": ($event) => (0, vue_exports.isRef)(drawerOpen) ? drawerOpen.value = $event : null,
				title: `Delivery log — ${(0, vue_exports.unref)(drawerW)?.url ?? ""}`
			}, {
				body: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
					if (_push) {
						if ((0, vue_exports.unref)(deliveriesLoading)) {
							_push(`<div class="space-y-2"${_scopeId}><!--[-->`);
							ssrRenderList(5, (i) => {
								_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$1, {
									key: i,
									class: "h-12 w-full rounded"
								}, null, _parent, _scopeId));
							});
							_push(`<!--]--></div>`);
						} else if (!(0, vue_exports.unref)(deliveries).length) _push((0, server_renderer_exports.ssrRenderComponent)(EmptyState_default, {
							icon: "i-lucide-inbox",
							color: "neutral",
							title: "No deliveries yet"
						}, null, _parent, _scopeId));
						else {
							_push(`<div class="space-y-2"${_scopeId}><!--[-->`);
							ssrRenderList((0, vue_exports.unref)(deliveries), (d) => {
								_push(`<div class="flex items-center gap-3 text-sm p-2 rounded border border-default/60"${_scopeId}>`);
								_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$3, {
									color: d.status === "delivered" ? "success" : d.status === "retrying" ? "warning" : "error",
									variant: "subtle",
									size: "sm"
								}, {
									default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
										if (_push) _push(`${(0, server_renderer_exports.ssrInterpolate)(d.status)}`);
										else return [(0, vue_exports.createTextVNode)((0, vue_exports.toDisplayString)(d.status), 1)];
									}),
									_: 2
								}, _parent, _scopeId));
								_push(`<span class="font-mono text-xs w-12"${_scopeId}>${(0, server_renderer_exports.ssrInterpolate)(d.responseCode ?? "—")}</span><div class="flex-1 min-w-0"${_scopeId}><div class="truncate font-mono text-xs"${_scopeId}>${(0, server_renderer_exports.ssrInterpolate)(d.messageId ?? "(instance event)")}</div><div class="text-xs text-dimmed"${_scopeId}>${(0, server_renderer_exports.ssrInterpolate)(d.attemptedAt)}</div></div></div>`);
							});
							_push(`<!--]--></div>`);
						}
					} else return [(0, vue_exports.unref)(deliveriesLoading) ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)("div", {
						key: 0,
						class: "space-y-2"
					}, [((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)(vue_exports.Fragment, null, renderList(5, (i) => {
						return (0, vue_exports.createVNode)(_sfc_main$1, {
							key: i,
							class: "h-12 w-full rounded"
						});
					}), 64))])) : !(0, vue_exports.unref)(deliveries).length ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)(EmptyState_default, {
						key: 1,
						icon: "i-lucide-inbox",
						color: "neutral",
						title: "No deliveries yet"
					})) : ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)("div", {
						key: 2,
						class: "space-y-2"
					}, [((0, vue_exports.openBlock)(true), (0, vue_exports.createBlock)(vue_exports.Fragment, null, renderList((0, vue_exports.unref)(deliveries), (d) => {
						return (0, vue_exports.openBlock)(), (0, vue_exports.createBlock)("div", {
							key: d.id,
							class: "flex items-center gap-3 text-sm p-2 rounded border border-default/60"
						}, [
							(0, vue_exports.createVNode)(_sfc_main$3, {
								color: d.status === "delivered" ? "success" : d.status === "retrying" ? "warning" : "error",
								variant: "subtle",
								size: "sm"
							}, {
								default: (0, vue_exports.withCtx)(() => [(0, vue_exports.createTextVNode)((0, vue_exports.toDisplayString)(d.status), 1)]),
								_: 2
							}, 1032, ["color"]),
							(0, vue_exports.createVNode)("span", { class: "font-mono text-xs w-12" }, (0, vue_exports.toDisplayString)(d.responseCode ?? "—"), 1),
							(0, vue_exports.createVNode)("div", { class: "flex-1 min-w-0" }, [(0, vue_exports.createVNode)("div", { class: "truncate font-mono text-xs" }, (0, vue_exports.toDisplayString)(d.messageId ?? "(instance event)"), 1), (0, vue_exports.createVNode)("div", { class: "text-xs text-dimmed" }, (0, vue_exports.toDisplayString)(d.attemptedAt), 1)])
						]);
					}), 128))]))];
				}),
				_: 1
			}, _parent));
			_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$6, {
				open: (0, vue_exports.unref)(createOpen),
				"onUpdate:open": ($event) => (0, vue_exports.isRef)(createOpen) ? createOpen.value = $event : null,
				title: "Add webhook"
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
						_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$1$1, { label: "Target URL" }, {
							default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
								if (_push) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$2$1, {
									modelValue: (0, vue_exports.unref)(cForm).url,
									"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(cForm).url = $event,
									placeholder: "https://hooks.example.dev/ingest",
									class: "w-full"
								}, null, _parent, _scopeId));
								else return [(0, vue_exports.createVNode)(_sfc_main$2$1, {
									modelValue: (0, vue_exports.unref)(cForm).url,
									"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(cForm).url = $event,
									placeholder: "https://hooks.example.dev/ingest",
									class: "w-full"
								}, null, 8, ["modelValue", "onUpdate:modelValue"])];
							}),
							_: 1
						}, _parent, _scopeId));
						_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$1$1, { label: "HMAC secret (optional)" }, {
							default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
								if (_push) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$2$1, {
									modelValue: (0, vue_exports.unref)(cForm).secret,
									"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(cForm).secret = $event,
									type: "password",
									class: "w-full"
								}, null, _parent, _scopeId));
								else return [(0, vue_exports.createVNode)(_sfc_main$2$1, {
									modelValue: (0, vue_exports.unref)(cForm).secret,
									"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(cForm).secret = $event,
									type: "password",
									class: "w-full"
								}, null, 8, ["modelValue", "onUpdate:modelValue"])];
							}),
							_: 1
						}, _parent, _scopeId));
						_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$1$1, { label: "Bound target kind" }, {
							default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
								if (_push) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$7, {
									modelValue: (0, vue_exports.unref)(cForm).boundKind,
									"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(cForm).boundKind = $event,
									items: kindItems,
									"value-key": "value",
									"label-key": "label",
									class: "w-full"
								}, null, _parent, _scopeId));
								else return [(0, vue_exports.createVNode)(_sfc_main$7, {
									modelValue: (0, vue_exports.unref)(cForm).boundKind,
									"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(cForm).boundKind = $event,
									items: kindItems,
									"value-key": "value",
									"label-key": "label",
									class: "w-full"
								}, null, 8, ["modelValue", "onUpdate:modelValue"])];
							}),
							_: 1
						}, _parent, _scopeId));
						if ((0, vue_exports.unref)(cForm).boundKind !== "anonymous") _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$1$1, { label: "Bound target" }, {
							default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
								if (_push) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$9, {
									modelValue: (0, vue_exports.unref)(cForm).boundId,
									"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(cForm).boundId = $event,
									items: (0, vue_exports.unref)(targetItems),
									"value-key": "value",
									"label-key": "label",
									placeholder: "choose…",
									class: "w-full"
								}, null, _parent, _scopeId));
								else return [(0, vue_exports.createVNode)(_sfc_main$9, {
									modelValue: (0, vue_exports.unref)(cForm).boundId,
									"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(cForm).boundId = $event,
									items: (0, vue_exports.unref)(targetItems),
									"value-key": "value",
									"label-key": "label",
									placeholder: "choose…",
									class: "w-full"
								}, null, 8, [
									"modelValue",
									"onUpdate:modelValue",
									"items"
								])];
							}),
							_: 1
						}, _parent, _scopeId));
						else _push(`<!---->`);
						_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$1$1, { label: "Max delivery attempts (1–20)" }, {
							default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
								if (_push) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$2$1, {
									modelValue: (0, vue_exports.unref)(cForm).attempts,
									"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(cForm).attempts = $event,
									modelModifiers: { number: true },
									type: "number",
									min: "1",
									max: "20",
									class: "w-32"
								}, null, _parent, _scopeId));
								else return [(0, vue_exports.createVNode)(_sfc_main$2$1, {
									modelValue: (0, vue_exports.unref)(cForm).attempts,
									"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(cForm).attempts = $event,
									modelModifiers: { number: true },
									type: "number",
									min: "1",
									max: "20",
									class: "w-32"
								}, null, 8, ["modelValue", "onUpdate:modelValue"])];
							}),
							_: 1
						}, _parent, _scopeId));
						_push(`<div class="flex items-center gap-2"${_scopeId}>`);
						_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$4, {
							modelValue: (0, vue_exports.unref)(cForm).enabled,
							"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(cForm).enabled = $event
						}, null, _parent, _scopeId));
						_push(`<span class="text-sm"${_scopeId}>Enabled</span></div></div>`);
					} else return [(0, vue_exports.createVNode)("div", { class: "space-y-3" }, [
						(0, vue_exports.unref)(cError) ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)(_sfc_main, {
							key: 0,
							color: "error",
							variant: "subtle",
							title: (0, vue_exports.unref)(cError)
						}, null, 8, ["title"])) : (0, vue_exports.createCommentVNode)("", true),
						(0, vue_exports.createVNode)(_sfc_main$1$1, { label: "Target URL" }, {
							default: (0, vue_exports.withCtx)(() => [(0, vue_exports.createVNode)(_sfc_main$2$1, {
								modelValue: (0, vue_exports.unref)(cForm).url,
								"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(cForm).url = $event,
								placeholder: "https://hooks.example.dev/ingest",
								class: "w-full"
							}, null, 8, ["modelValue", "onUpdate:modelValue"])]),
							_: 1
						}),
						(0, vue_exports.createVNode)(_sfc_main$1$1, { label: "HMAC secret (optional)" }, {
							default: (0, vue_exports.withCtx)(() => [(0, vue_exports.createVNode)(_sfc_main$2$1, {
								modelValue: (0, vue_exports.unref)(cForm).secret,
								"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(cForm).secret = $event,
								type: "password",
								class: "w-full"
							}, null, 8, ["modelValue", "onUpdate:modelValue"])]),
							_: 1
						}),
						(0, vue_exports.createVNode)(_sfc_main$1$1, { label: "Bound target kind" }, {
							default: (0, vue_exports.withCtx)(() => [(0, vue_exports.createVNode)(_sfc_main$7, {
								modelValue: (0, vue_exports.unref)(cForm).boundKind,
								"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(cForm).boundKind = $event,
								items: kindItems,
								"value-key": "value",
								"label-key": "label",
								class: "w-full"
							}, null, 8, ["modelValue", "onUpdate:modelValue"])]),
							_: 1
						}),
						(0, vue_exports.unref)(cForm).boundKind !== "anonymous" ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)(_sfc_main$1$1, {
							key: 1,
							label: "Bound target"
						}, {
							default: (0, vue_exports.withCtx)(() => [(0, vue_exports.createVNode)(_sfc_main$9, {
								modelValue: (0, vue_exports.unref)(cForm).boundId,
								"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(cForm).boundId = $event,
								items: (0, vue_exports.unref)(targetItems),
								"value-key": "value",
								"label-key": "label",
								placeholder: "choose…",
								class: "w-full"
							}, null, 8, [
								"modelValue",
								"onUpdate:modelValue",
								"items"
							])]),
							_: 1
						})) : (0, vue_exports.createCommentVNode)("", true),
						(0, vue_exports.createVNode)(_sfc_main$1$1, { label: "Max delivery attempts (1–20)" }, {
							default: (0, vue_exports.withCtx)(() => [(0, vue_exports.createVNode)(_sfc_main$2$1, {
								modelValue: (0, vue_exports.unref)(cForm).attempts,
								"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(cForm).attempts = $event,
								modelModifiers: { number: true },
								type: "number",
								min: "1",
								max: "20",
								class: "w-32"
							}, null, 8, ["modelValue", "onUpdate:modelValue"])]),
							_: 1
						}),
						(0, vue_exports.createVNode)("div", { class: "flex items-center gap-2" }, [(0, vue_exports.createVNode)(_sfc_main$4, {
							modelValue: (0, vue_exports.unref)(cForm).enabled,
							"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(cForm).enabled = $event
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
			_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$6, {
				open: (0, vue_exports.unref)(delOpen),
				"onUpdate:open": ($event) => (0, vue_exports.isRef)(delOpen) ? delOpen.value = $event : null,
				title: "Delete webhook"
			}, {
				body: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
					if (_push) _push(`<p class="text-sm"${_scopeId}>Delete <span class="font-medium"${_scopeId}>${(0, server_renderer_exports.ssrInterpolate)((0, vue_exports.unref)(delTarget)?.url)}</span> and its delivery log?</p>`);
					else return [(0, vue_exports.createVNode)("p", { class: "text-sm" }, [
						(0, vue_exports.createTextVNode)("Delete "),
						(0, vue_exports.createVNode)("span", { class: "font-medium" }, (0, vue_exports.toDisplayString)((0, vue_exports.unref)(delTarget)?.url), 1),
						(0, vue_exports.createTextVNode)(" and its delivery log?")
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
// app/pages/admin/webhooks.vue
var _sfc_setup = webhooks_vue_vue_type_script_setup_true_lang_default.setup;
webhooks_vue_vue_type_script_setup_true_lang_default.setup = (props, ctx) => {
	const ssrContext = (0, vue_exports.useSSRContext)();
	(ssrContext.modules || (ssrContext.modules = /* @__PURE__ */ new Set())).add("pages/admin/webhooks.vue");
	return _sfc_setup ? _sfc_setup(props, ctx) : void 0;
};
var webhooks_default = webhooks_vue_vue_type_script_setup_true_lang_default;

export { webhooks_default as default };
//# sourceMappingURL=webhooks-CN3N50Mu.mjs.map
