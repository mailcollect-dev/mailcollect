import { v as vue_exports, f as useToast, s as server_renderer_exports, e as _sfc_main$8, a as ssrRenderList, _ as _sfc_main$11, g as apiFetch, h as errMessage } from '../virtual/entry.mjs';
import { _ as _sfc_main } from './Alert-BWMmgL1s.mjs';
import { _ as _sfc_main$1 } from './Skeleton-Boe6eoni.mjs';
import { _ as _sfc_main$2, a as _sfc_main$1$1, b as _sfc_main$2$1 } from './Card-Bt5pEAU2.mjs';
import { _ as _sfc_main$3 } from './Badge-Dzoqiv7M.mjs';
import { _ as _sfc_main$4 } from './Modal-BX0fuPCi.mjs';
import { _ as _sfc_main$5 } from './Select-CiXQ8DSS.mjs';
import { _ as _sfc_main$6 } from './Switch-nK5zmHWY.mjs';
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
import './useFocusGuards-BhRMyKs2.mjs';

// app/pages/admin/users.vue?vue&type=script&setup=true&lang.ts
var users_vue_vue_type_script_setup_true_lang_default = /*@__PURE__*/ (0, vue_exports.defineComponent)({
	__name: "users",
	__ssrInlineRender: true,
	setup(__props) {
		const toast = useToast();
		const users = (0, vue_exports.ref)([]);
		const loading = (0, vue_exports.ref)(true);
		const error = (0, vue_exports.ref)("");
		async function load() {
			loading.value = true;
			error.value = "";
			try {
				users.value = await apiFetch("/api/v1/admin/users");
			} catch (e) {
				error.value = errMessage(e);
			} finally {
				loading.value = false;
			}
		}
		const createOpen = (0, vue_exports.ref)(false);
		const cForm = (0, vue_exports.reactive)({
			email: "",
			name: "",
			password: "",
			role: "user"
		});
		const cError = (0, vue_exports.ref)("");
		async function doCreate() {
			cError.value = "";
			try {
				await apiFetch("/api/v1/admin/users", {
					method: "POST",
					body: {
						email: cForm.email,
						password: cForm.password,
						name: cForm.name || void 0,
						role: cForm.role
					}
				});
				toast.add({
					title: `User ${cForm.email} created`,
					color: "success"
				});
				createOpen.value = false;
				Object.assign(cForm, {
					email: "",
					name: "",
					password: "",
					role: "user"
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
			role: "user",
			enabled: true,
			password: ""
		});
		const eError = (0, vue_exports.ref)("");
		function startEdit(u) {
			eTarget.value = u;
			Object.assign(eForm, {
				name: u.name ?? "",
				role: u.role,
				enabled: u.enabled,
				password: ""
			});
			eError.value = "";
			editOpen.value = true;
		}
		async function doEdit() {
			if (!eTarget.value) return;
			eError.value = "";
			try {
				await apiFetch(`/api/v1/admin/users/${eTarget.value.id}`, {
					method: "PATCH",
					body: {
						name: eForm.name || null,
						role: eForm.role,
						enabled: eForm.enabled,
						...eForm.password ? { password: eForm.password } : {}
					}
				});
				toast.add({
					title: "User updated",
					color: "success"
				});
				editOpen.value = false;
				await load();
			} catch (e) {
				eError.value = errMessage(e);
			}
		}
		const delOpen = (0, vue_exports.ref)(false);
		const delTarget = (0, vue_exports.ref)(null);
		const delError = (0, vue_exports.ref)("");
		async function doDelete() {
			if (!delTarget.value) return;
			delError.value = "";
			try {
				await apiFetch(`/api/v1/admin/users/${delTarget.value.id}`, { method: "DELETE" });
				toast.add({
					title: "User deleted",
					color: "success"
				});
				delOpen.value = false;
				await load();
			} catch (e) {
				delError.value = errMessage(e);
			}
		}
		return (_ctx, _push, _parent, _attrs) => {
			_push(`<div${(0, server_renderer_exports.ssrRenderAttrs)((0, vue_exports.mergeProps)({ class: "max-w-4xl mx-auto p-4 pb-16" }, _attrs))}><div class="flex items-center justify-between mb-4"><h1 class="text-xl font-semibold">Users</h1>`);
			_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
				icon: "i-lucide-user-plus",
				label: "Create user",
				onClick: ($event) => createOpen.value = true
			}, null, _parent));
			_push(`</div>`);
			if ((0, vue_exports.unref)(error)) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main, {
				color: "error",
				variant: "subtle",
				icon: "i-lucide-triangle-alert",
				title: "Could not load users",
				description: (0, vue_exports.unref)(error),
				class: "mb-3"
			}, null, _parent));
			else _push(`<!---->`);
			if ((0, vue_exports.unref)(loading)) {
				_push(`<div class="space-y-2"><!--[-->`);
				ssrRenderList(4, (i) => {
					_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$1, {
						key: i,
						class: "h-14 w-full rounded-lg"
					}, null, _parent));
				});
				_push(`<!--]--></div>`);
			} else {
				_push(`<div class="space-y-2"><!--[-->`);
				ssrRenderList((0, vue_exports.unref)(users), (u) => {
					_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$2, { key: u.id }, {
						default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
							if (_push) {
								_push(`<div class="flex flex-wrap items-center gap-3"${_scopeId}>`);
								_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$11, {
									name: u.name ?? u.email,
									size: "md"
								}, null, _parent, _scopeId));
								_push(`<div class="min-w-0 flex-1"${_scopeId}><div class="font-medium truncate"${_scopeId}>${(0, server_renderer_exports.ssrInterpolate)(u.name ?? "—")}</div><div class="text-sm text-muted truncate"${_scopeId}>${(0, server_renderer_exports.ssrInterpolate)(u.email)}</div></div><div class="flex items-center gap-2"${_scopeId}>`);
								_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$3, {
									color: u.role === "admin" ? "primary" : "neutral",
									variant: "subtle"
								}, {
									default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
										if (_push) _push(`${(0, server_renderer_exports.ssrInterpolate)(u.role)}`);
										else return [(0, vue_exports.createTextVNode)((0, vue_exports.toDisplayString)(u.role), 1)];
									}),
									_: 2
								}, _parent, _scopeId));
								_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$3, {
									color: u.enabled ? "success" : "error",
									variant: "subtle"
								}, {
									default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
										if (_push) _push(`${(0, server_renderer_exports.ssrInterpolate)(u.enabled ? "enabled" : "disabled")}`);
										else return [(0, vue_exports.createTextVNode)((0, vue_exports.toDisplayString)(u.enabled ? "enabled" : "disabled"), 1)];
									}),
									_: 2
								}, _parent, _scopeId));
								_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
									size: "xs",
									variant: "ghost",
									color: "neutral",
									icon: "i-lucide-pencil",
									"aria-label": "Edit user",
									onClick: ($event) => startEdit(u)
								}, null, _parent, _scopeId));
								_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
									size: "xs",
									variant: "ghost",
									color: "error",
									icon: "i-lucide-trash-2",
									"aria-label": "Delete user",
									onClick: ($event) => {
										delTarget.value = u;
										delOpen.value = true;
									}
								}, null, _parent, _scopeId));
								_push(`</div></div>`);
							} else return [(0, vue_exports.createVNode)("div", { class: "flex flex-wrap items-center gap-3" }, [
								(0, vue_exports.createVNode)(_sfc_main$11, {
									name: u.name ?? u.email,
									size: "md"
								}, null, 8, ["name"]),
								(0, vue_exports.createVNode)("div", { class: "min-w-0 flex-1" }, [(0, vue_exports.createVNode)("div", { class: "font-medium truncate" }, (0, vue_exports.toDisplayString)(u.name ?? "—"), 1), (0, vue_exports.createVNode)("div", { class: "text-sm text-muted truncate" }, (0, vue_exports.toDisplayString)(u.email), 1)]),
								(0, vue_exports.createVNode)("div", { class: "flex items-center gap-2" }, [
									(0, vue_exports.createVNode)(_sfc_main$3, {
										color: u.role === "admin" ? "primary" : "neutral",
										variant: "subtle"
									}, {
										default: (0, vue_exports.withCtx)(() => [(0, vue_exports.createTextVNode)((0, vue_exports.toDisplayString)(u.role), 1)]),
										_: 2
									}, 1032, ["color"]),
									(0, vue_exports.createVNode)(_sfc_main$3, {
										color: u.enabled ? "success" : "error",
										variant: "subtle"
									}, {
										default: (0, vue_exports.withCtx)(() => [(0, vue_exports.createTextVNode)((0, vue_exports.toDisplayString)(u.enabled ? "enabled" : "disabled"), 1)]),
										_: 2
									}, 1032, ["color"]),
									(0, vue_exports.createVNode)(_sfc_main$8, {
										size: "xs",
										variant: "ghost",
										color: "neutral",
										icon: "i-lucide-pencil",
										"aria-label": "Edit user",
										onClick: ($event) => startEdit(u)
									}, null, 8, ["onClick"]),
									(0, vue_exports.createVNode)(_sfc_main$8, {
										size: "xs",
										variant: "ghost",
										color: "error",
										icon: "i-lucide-trash-2",
										"aria-label": "Delete user",
										onClick: ($event) => {
											delTarget.value = u;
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
			_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$4, {
				open: (0, vue_exports.unref)(createOpen),
				"onUpdate:open": ($event) => (0, vue_exports.isRef)(createOpen) ? createOpen.value = $event : null,
				title: "Create user"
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
						_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$1$1, { label: "Email" }, {
							default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
								if (_push) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$2$1, {
									modelValue: (0, vue_exports.unref)(cForm).email,
									"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(cForm).email = $event,
									type: "email",
									class: "w-full"
								}, null, _parent, _scopeId));
								else return [(0, vue_exports.createVNode)(_sfc_main$2$1, {
									modelValue: (0, vue_exports.unref)(cForm).email,
									"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(cForm).email = $event,
									type: "email",
									class: "w-full"
								}, null, 8, ["modelValue", "onUpdate:modelValue"])];
							}),
							_: 1
						}, _parent, _scopeId));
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
						_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$1$1, { label: "Password (min 8 chars)" }, {
							default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
								if (_push) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$2$1, {
									modelValue: (0, vue_exports.unref)(cForm).password,
									"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(cForm).password = $event,
									type: "password",
									class: "w-full"
								}, null, _parent, _scopeId));
								else return [(0, vue_exports.createVNode)(_sfc_main$2$1, {
									modelValue: (0, vue_exports.unref)(cForm).password,
									"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(cForm).password = $event,
									type: "password",
									class: "w-full"
								}, null, 8, ["modelValue", "onUpdate:modelValue"])];
							}),
							_: 1
						}, _parent, _scopeId));
						_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$1$1, { label: "Role" }, {
							default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
								if (_push) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$5, {
									modelValue: (0, vue_exports.unref)(cForm).role,
									"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(cForm).role = $event,
									items: [{
										value: "user",
										label: "user"
									}, {
										value: "admin",
										label: "admin"
									}],
									"value-key": "value",
									"label-key": "label",
									class: "w-full"
								}, null, _parent, _scopeId));
								else return [(0, vue_exports.createVNode)(_sfc_main$5, {
									modelValue: (0, vue_exports.unref)(cForm).role,
									"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(cForm).role = $event,
									items: [{
										value: "user",
										label: "user"
									}, {
										value: "admin",
										label: "admin"
									}],
									"value-key": "value",
									"label-key": "label",
									class: "w-full"
								}, null, 8, ["modelValue", "onUpdate:modelValue"])];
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
						(0, vue_exports.createVNode)(_sfc_main$1$1, { label: "Email" }, {
							default: (0, vue_exports.withCtx)(() => [(0, vue_exports.createVNode)(_sfc_main$2$1, {
								modelValue: (0, vue_exports.unref)(cForm).email,
								"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(cForm).email = $event,
								type: "email",
								class: "w-full"
							}, null, 8, ["modelValue", "onUpdate:modelValue"])]),
							_: 1
						}),
						(0, vue_exports.createVNode)(_sfc_main$1$1, { label: "Name" }, {
							default: (0, vue_exports.withCtx)(() => [(0, vue_exports.createVNode)(_sfc_main$2$1, {
								modelValue: (0, vue_exports.unref)(cForm).name,
								"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(cForm).name = $event,
								class: "w-full"
							}, null, 8, ["modelValue", "onUpdate:modelValue"])]),
							_: 1
						}),
						(0, vue_exports.createVNode)(_sfc_main$1$1, { label: "Password (min 8 chars)" }, {
							default: (0, vue_exports.withCtx)(() => [(0, vue_exports.createVNode)(_sfc_main$2$1, {
								modelValue: (0, vue_exports.unref)(cForm).password,
								"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(cForm).password = $event,
								type: "password",
								class: "w-full"
							}, null, 8, ["modelValue", "onUpdate:modelValue"])]),
							_: 1
						}),
						(0, vue_exports.createVNode)(_sfc_main$1$1, { label: "Role" }, {
							default: (0, vue_exports.withCtx)(() => [(0, vue_exports.createVNode)(_sfc_main$5, {
								modelValue: (0, vue_exports.unref)(cForm).role,
								"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(cForm).role = $event,
								items: [{
									value: "user",
									label: "user"
								}, {
									value: "admin",
									label: "admin"
								}],
								"value-key": "value",
								"label-key": "label",
								class: "w-full"
							}, null, 8, ["modelValue", "onUpdate:modelValue"])]),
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
			_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$4, {
				open: (0, vue_exports.unref)(editOpen),
				"onUpdate:open": ($event) => (0, vue_exports.isRef)(editOpen) ? editOpen.value = $event : null,
				title: `Edit ${(0, vue_exports.unref)(eTarget)?.email ?? ""}`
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
						_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$1$1, { label: "Role" }, {
							default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
								if (_push) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$5, {
									modelValue: (0, vue_exports.unref)(eForm).role,
									"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(eForm).role = $event,
									items: [{
										value: "user",
										label: "user"
									}, {
										value: "admin",
										label: "admin"
									}],
									"value-key": "value",
									"label-key": "label",
									class: "w-full"
								}, null, _parent, _scopeId));
								else return [(0, vue_exports.createVNode)(_sfc_main$5, {
									modelValue: (0, vue_exports.unref)(eForm).role,
									"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(eForm).role = $event,
									items: [{
										value: "user",
										label: "user"
									}, {
										value: "admin",
										label: "admin"
									}],
									"value-key": "value",
									"label-key": "label",
									class: "w-full"
								}, null, 8, ["modelValue", "onUpdate:modelValue"])];
							}),
							_: 1
						}, _parent, _scopeId));
						_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$1$1, { label: "New password (leave blank to keep)" }, {
							default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
								if (_push) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$2$1, {
									modelValue: (0, vue_exports.unref)(eForm).password,
									"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(eForm).password = $event,
									type: "password",
									class: "w-full"
								}, null, _parent, _scopeId));
								else return [(0, vue_exports.createVNode)(_sfc_main$2$1, {
									modelValue: (0, vue_exports.unref)(eForm).password,
									"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(eForm).password = $event,
									type: "password",
									class: "w-full"
								}, null, 8, ["modelValue", "onUpdate:modelValue"])];
							}),
							_: 1
						}, _parent, _scopeId));
						_push(`<div class="flex items-center gap-2"${_scopeId}>`);
						_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$6, {
							modelValue: (0, vue_exports.unref)(eForm).enabled,
							"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(eForm).enabled = $event
						}, null, _parent, _scopeId));
						_push(`<span class="text-sm"${_scopeId}>Account enabled</span></div></div>`);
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
						(0, vue_exports.createVNode)(_sfc_main$1$1, { label: "Role" }, {
							default: (0, vue_exports.withCtx)(() => [(0, vue_exports.createVNode)(_sfc_main$5, {
								modelValue: (0, vue_exports.unref)(eForm).role,
								"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(eForm).role = $event,
								items: [{
									value: "user",
									label: "user"
								}, {
									value: "admin",
									label: "admin"
								}],
								"value-key": "value",
								"label-key": "label",
								class: "w-full"
							}, null, 8, ["modelValue", "onUpdate:modelValue"])]),
							_: 1
						}),
						(0, vue_exports.createVNode)(_sfc_main$1$1, { label: "New password (leave blank to keep)" }, {
							default: (0, vue_exports.withCtx)(() => [(0, vue_exports.createVNode)(_sfc_main$2$1, {
								modelValue: (0, vue_exports.unref)(eForm).password,
								"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(eForm).password = $event,
								type: "password",
								class: "w-full"
							}, null, 8, ["modelValue", "onUpdate:modelValue"])]),
							_: 1
						}),
						(0, vue_exports.createVNode)("div", { class: "flex items-center gap-2" }, [(0, vue_exports.createVNode)(_sfc_main$6, {
							modelValue: (0, vue_exports.unref)(eForm).enabled,
							"onUpdate:modelValue": ($event) => (0, vue_exports.unref)(eForm).enabled = $event
						}, null, 8, ["modelValue", "onUpdate:modelValue"]), (0, vue_exports.createVNode)("span", { class: "text-sm" }, "Account enabled")])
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
			_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$4, {
				open: (0, vue_exports.unref)(delOpen),
				"onUpdate:open": ($event) => (0, vue_exports.isRef)(delOpen) ? delOpen.value = $event : null,
				title: "Delete user"
			}, {
				body: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
					if (_push) {
						if ((0, vue_exports.unref)(delError)) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main, {
							color: "error",
							variant: "subtle",
							title: (0, vue_exports.unref)(delError),
							class: "mb-2"
						}, null, _parent, _scopeId));
						else _push(`<!---->`);
						_push(`<p class="text-sm"${_scopeId}>Remove <span class="font-medium"${_scopeId}>${(0, server_renderer_exports.ssrInterpolate)((0, vue_exports.unref)(delTarget)?.email)}</span>? Their filters and group memberships are removed; messages are untouched.</p>`);
					} else return [(0, vue_exports.unref)(delError) ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)(_sfc_main, {
						key: 0,
						color: "error",
						variant: "subtle",
						title: (0, vue_exports.unref)(delError),
						class: "mb-2"
					}, null, 8, ["title"])) : (0, vue_exports.createCommentVNode)("", true), (0, vue_exports.createVNode)("p", { class: "text-sm" }, [
						(0, vue_exports.createTextVNode)("Remove "),
						(0, vue_exports.createVNode)("span", { class: "font-medium" }, (0, vue_exports.toDisplayString)((0, vue_exports.unref)(delTarget)?.email), 1),
						(0, vue_exports.createTextVNode)("? Their filters and group memberships are removed; messages are untouched.")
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
// app/pages/admin/users.vue
var _sfc_setup = users_vue_vue_type_script_setup_true_lang_default.setup;
users_vue_vue_type_script_setup_true_lang_default.setup = (props, ctx) => {
	const ssrContext = (0, vue_exports.useSSRContext)();
	(ssrContext.modules || (ssrContext.modules = /* @__PURE__ */ new Set())).add("pages/admin/users.vue");
	return _sfc_setup ? _sfc_setup(props, ctx) : void 0;
};
var users_default = users_vue_vue_type_script_setup_true_lang_default;

export { users_default as default };
//# sourceMappingURL=users-CqFRuWyY.mjs.map
