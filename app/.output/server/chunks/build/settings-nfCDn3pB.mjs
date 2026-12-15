import { v as vue_exports, f as useToast, s as server_renderer_exports, e as _sfc_main$8, a as ssrRenderList, g as apiFetch, h as errMessage, ab as navigateTo } from '../virtual/entry.mjs';
import { _ as _sfc_main } from './Alert-BWMmgL1s.mjs';
import { _ as _sfc_main$1, a as _sfc_main$1$1, b as _sfc_main$2 } from './Card-Bt5pEAU2.mjs';
import { _ as _sfc_main$3 } from './Switch-nK5zmHWY.mjs';
import { _ as _sfc_main$4 } from './Skeleton-Boe6eoni.mjs';
import { _ as _sfc_main$5 } from './Modal-BX0fuPCi.mjs';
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

// app/pages/admin/settings.vue?vue&type=script&setup=true&lang.ts
var settings_vue_vue_type_script_setup_true_lang_default = /*@__PURE__*/ (0, vue_exports.defineComponent)({
	__name: "settings",
	__ssrInlineRender: true,
	setup(__props) {
		const toast = useToast();
		const settings = (0, vue_exports.ref)(null);
		const loading = (0, vue_exports.ref)(true);
		const error = (0, vue_exports.ref)("");
		const saving = (0, vue_exports.ref)(false);
		const retentionDays = (0, vue_exports.ref)("");
		const maxCount = (0, vue_exports.ref)("");
		const maxSizeMb = (0, vue_exports.ref)("");
		async function load() {
			loading.value = true;
			error.value = "";
			try {
				settings.value = await apiFetch("/api/v1/admin/settings");
				retentionDays.value = settings.value.retentionDays === null ? "" : String(settings.value.retentionDays);
				maxCount.value = settings.value.maxMessageCount === null ? "" : String(settings.value.maxMessageCount);
				maxSizeMb.value = settings.value.maxStoreSizeMb === null ? "" : String(settings.value.maxStoreSizeMb);
			} catch (e) {
				error.value = errMessage(e);
			} finally {
				loading.value = false;
			}
		}
		function num(v) {
			const n = Number(v);
			return v.trim() === "" || Number.isNaN(n) ? null : Math.max(0, Math.floor(n));
		}
		async function saveRetention() {
			if (!settings.value) return;
			saving.value = true;
			try {
				settings.value = await apiFetch("/api/v1/admin/settings", {
					method: "PATCH",
					body: {
						retentionDays: num(retentionDays.value),
						maxMessageCount: num(maxCount.value),
						maxStoreSizeMb: num(maxSizeMb.value)
					}
				});
				toast.add({
					title: "Retention settings saved",
					color: "success"
				});
			} catch (e) {
				toast.add({
					title: "Save failed",
					description: errMessage(e),
					color: "error"
				});
			} finally {
				saving.value = false;
			}
		}
		async function patchSettings(body, label) {
			if (!settings.value) return;
			try {
				settings.value = await apiFetch("/api/v1/admin/settings", {
					method: "PATCH",
					body
				});
				toast.add({
					title: label,
					color: "success"
				});
			} catch (e) {
				toast.add({
					title: "Save failed",
					description: errMessage(e),
					color: "error"
				});
				await load();
			}
		}
		async function simulate() {
			try {
				const msg = await apiFetch("/api/v1/ingest/simulate", { method: "POST" });
				toast.add({
					title: "Message injected",
					description: msg.subject,
					color: "success"
				});
			} catch (e) {
				toast.add({
					title: "Simulate failed",
					description: errMessage(e),
					color: "error"
				});
			}
		}
		const wipeOpen = (0, vue_exports.ref)(false);
		async function wipe() {
			try {
				await apiFetch("/api/v1/admin/dev/fresh", { method: "POST" });
				toast.add({
					title: "Instance reset — heading to setup wizard",
					color: "info"
				});
				await navigateTo("/setup");
			} catch (e) {
				toast.add({
					title: "Reset failed",
					description: errMessage(e),
					color: "error"
				});
			}
		}
		return (_ctx, _push, _parent, _attrs) => {
			_push(`<div${(0, server_renderer_exports.ssrRenderAttrs)((0, vue_exports.mergeProps)({ class: "max-w-3xl mx-auto p-4 pb-16 space-y-6" }, _attrs))}><h1 class="text-xl font-semibold">Instance settings</h1>`);
			if ((0, vue_exports.unref)(error)) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main, {
				color: "error",
				variant: "subtle",
				icon: "i-lucide-triangle-alert",
				title: "Could not load settings",
				description: (0, vue_exports.unref)(error)
			}, null, _parent));
			else _push(`<!---->`);
			if ((0, vue_exports.unref)(settings)) {
				_push(`<!--[--><section><h2 class="text-sm font-semibold text-muted uppercase tracking-wide mb-3">Retention</h2>`);
				_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$1, null, {
					default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
						if (_push) {
							_push(`<p class="text-xs text-dimmed mb-3"${_scopeId}>Keep forever by default. Oldest messages are evicted first when caps trigger. (Mock: caps are stored, no purge job runs here.)</p><div class="grid grid-cols-1 sm:grid-cols-3 gap-3"${_scopeId}>`);
							_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$1$1, { label: "TTL (days, empty = keep forever)" }, {
								default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
									if (_push) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$2, {
										modelValue: (0, vue_exports.unref)(retentionDays),
										"onUpdate:modelValue": ($event) => (0, vue_exports.isRef)(retentionDays) ? retentionDays.value = $event : null,
										type: "number",
										min: "0",
										placeholder: "∞",
										class: "w-full"
									}, null, _parent, _scopeId));
									else return [(0, vue_exports.createVNode)(_sfc_main$2, {
										modelValue: (0, vue_exports.unref)(retentionDays),
										"onUpdate:modelValue": ($event) => (0, vue_exports.isRef)(retentionDays) ? retentionDays.value = $event : null,
										type: "number",
										min: "0",
										placeholder: "∞",
										class: "w-full"
									}, null, 8, ["modelValue", "onUpdate:modelValue"])];
								}),
								_: 1
							}, _parent, _scopeId));
							_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$1$1, { label: "Max messages" }, {
								default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
									if (_push) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$2, {
										modelValue: (0, vue_exports.unref)(maxCount),
										"onUpdate:modelValue": ($event) => (0, vue_exports.isRef)(maxCount) ? maxCount.value = $event : null,
										type: "number",
										min: "0",
										placeholder: "∞",
										class: "w-full"
									}, null, _parent, _scopeId));
									else return [(0, vue_exports.createVNode)(_sfc_main$2, {
										modelValue: (0, vue_exports.unref)(maxCount),
										"onUpdate:modelValue": ($event) => (0, vue_exports.isRef)(maxCount) ? maxCount.value = $event : null,
										type: "number",
										min: "0",
										placeholder: "∞",
										class: "w-full"
									}, null, 8, ["modelValue", "onUpdate:modelValue"])];
								}),
								_: 1
							}, _parent, _scopeId));
							_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$1$1, { label: "Max store size (MB)" }, {
								default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
									if (_push) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$2, {
										modelValue: (0, vue_exports.unref)(maxSizeMb),
										"onUpdate:modelValue": ($event) => (0, vue_exports.isRef)(maxSizeMb) ? maxSizeMb.value = $event : null,
										type: "number",
										min: "0",
										placeholder: "∞",
										class: "w-full"
									}, null, _parent, _scopeId));
									else return [(0, vue_exports.createVNode)(_sfc_main$2, {
										modelValue: (0, vue_exports.unref)(maxSizeMb),
										"onUpdate:modelValue": ($event) => (0, vue_exports.isRef)(maxSizeMb) ? maxSizeMb.value = $event : null,
										type: "number",
										min: "0",
										placeholder: "∞",
										class: "w-full"
									}, null, 8, ["modelValue", "onUpdate:modelValue"])];
								}),
								_: 1
							}, _parent, _scopeId));
							_push(`</div>`);
							_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
								class: "mt-3",
								loading: (0, vue_exports.unref)(saving),
								label: "Save retention",
								onClick: saveRetention
							}, null, _parent, _scopeId));
						} else return [
							(0, vue_exports.createVNode)("p", { class: "text-xs text-dimmed mb-3" }, "Keep forever by default. Oldest messages are evicted first when caps trigger. (Mock: caps are stored, no purge job runs here.)"),
							(0, vue_exports.createVNode)("div", { class: "grid grid-cols-1 sm:grid-cols-3 gap-3" }, [
								(0, vue_exports.createVNode)(_sfc_main$1$1, { label: "TTL (days, empty = keep forever)" }, {
									default: (0, vue_exports.withCtx)(() => [(0, vue_exports.createVNode)(_sfc_main$2, {
										modelValue: (0, vue_exports.unref)(retentionDays),
										"onUpdate:modelValue": ($event) => (0, vue_exports.isRef)(retentionDays) ? retentionDays.value = $event : null,
										type: "number",
										min: "0",
										placeholder: "∞",
										class: "w-full"
									}, null, 8, ["modelValue", "onUpdate:modelValue"])]),
									_: 1
								}),
								(0, vue_exports.createVNode)(_sfc_main$1$1, { label: "Max messages" }, {
									default: (0, vue_exports.withCtx)(() => [(0, vue_exports.createVNode)(_sfc_main$2, {
										modelValue: (0, vue_exports.unref)(maxCount),
										"onUpdate:modelValue": ($event) => (0, vue_exports.isRef)(maxCount) ? maxCount.value = $event : null,
										type: "number",
										min: "0",
										placeholder: "∞",
										class: "w-full"
									}, null, 8, ["modelValue", "onUpdate:modelValue"])]),
									_: 1
								}),
								(0, vue_exports.createVNode)(_sfc_main$1$1, { label: "Max store size (MB)" }, {
									default: (0, vue_exports.withCtx)(() => [(0, vue_exports.createVNode)(_sfc_main$2, {
										modelValue: (0, vue_exports.unref)(maxSizeMb),
										"onUpdate:modelValue": ($event) => (0, vue_exports.isRef)(maxSizeMb) ? maxSizeMb.value = $event : null,
										type: "number",
										min: "0",
										placeholder: "∞",
										class: "w-full"
									}, null, 8, ["modelValue", "onUpdate:modelValue"])]),
									_: 1
								})
							]),
							(0, vue_exports.createVNode)(_sfc_main$8, {
								class: "mt-3",
								loading: (0, vue_exports.unref)(saving),
								label: "Save retention",
								onClick: saveRetention
							}, null, 8, ["loading"])
						];
					}),
					_: 1
				}, _parent));
				_push(`</section><section><h2 class="text-sm font-semibold text-muted uppercase tracking-wide mb-3">Access</h2>`);
				_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$1, { class: "space-y-4" }, {
					default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
						if (_push) {
							_push(`<div class="flex items-center justify-between"${_scopeId}><div${_scopeId}><div class="text-sm font-medium"${_scopeId}>Anonymous access</div><div class="text-xs text-dimmed"${_scopeId}>Shared anonymous identity may browse visible mail</div></div>`);
							_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$3, {
								"model-value": (0, vue_exports.unref)(settings).anonymousEnabled,
								"onUpdate:modelValue": (v) => patchSettings({ anonymousEnabled: v }, `Anonymous access ${v ? "enabled" : "disabled"}`)
							}, null, _parent, _scopeId));
							_push(`</div><div class="flex items-center justify-between"${_scopeId}><div${_scopeId}><div class="text-sm font-medium"${_scopeId}>Seeded “allow all → anonymous” rule</div><div class="text-xs text-dimmed"${_scopeId}>The bootstrap seed; disabling it restricts anonymous visibility globally</div></div>`);
							_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$3, {
								color: "warning",
								"model-value": (0, vue_exports.unref)(settings).seededAllowAllActive,
								"onUpdate:modelValue": (v) => patchSettings({ seededAllowAllActive: v }, `Seeded allow-all rule ${v ? "re-enabled" : "disabled"}`)
							}, null, _parent, _scopeId));
							_push(`</div>`);
						} else return [(0, vue_exports.createVNode)("div", { class: "flex items-center justify-between" }, [(0, vue_exports.createVNode)("div", null, [(0, vue_exports.createVNode)("div", { class: "text-sm font-medium" }, "Anonymous access"), (0, vue_exports.createVNode)("div", { class: "text-xs text-dimmed" }, "Shared anonymous identity may browse visible mail")]), (0, vue_exports.createVNode)(_sfc_main$3, {
							"model-value": (0, vue_exports.unref)(settings).anonymousEnabled,
							"onUpdate:modelValue": (v) => patchSettings({ anonymousEnabled: v }, `Anonymous access ${v ? "enabled" : "disabled"}`)
						}, null, 8, ["model-value", "onUpdate:modelValue"])]), (0, vue_exports.createVNode)("div", { class: "flex items-center justify-between" }, [(0, vue_exports.createVNode)("div", null, [(0, vue_exports.createVNode)("div", { class: "text-sm font-medium" }, "Seeded “allow all → anonymous” rule"), (0, vue_exports.createVNode)("div", { class: "text-xs text-dimmed" }, "The bootstrap seed; disabling it restricts anonymous visibility globally")]), (0, vue_exports.createVNode)(_sfc_main$3, {
							color: "warning",
							"model-value": (0, vue_exports.unref)(settings).seededAllowAllActive,
							"onUpdate:modelValue": (v) => patchSettings({ seededAllowAllActive: v }, `Seeded allow-all rule ${v ? "re-enabled" : "disabled"}`)
						}, null, 8, ["model-value", "onUpdate:modelValue"])])];
					}),
					_: 1
				}, _parent));
				_push(`</section><section><h2 class="text-sm font-semibold text-muted uppercase tracking-wide mb-3">Analysis</h2>`);
				_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$1, null, {
					default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
						if (_push) {
							_push(`<div class="flex items-center justify-between"${_scopeId}><div${_scopeId}><div class="text-sm font-medium"${_scopeId}>Link check</div><div class="text-xs text-dimmed"${_scopeId}>Async link extraction on ingest (real backend; stored here)</div></div>`);
							_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$3, {
								"model-value": (0, vue_exports.unref)(settings).linkCheckEnabled,
								"onUpdate:modelValue": (v) => patchSettings({ linkCheckEnabled: v }, `Link check ${v ? "on" : "off"}`)
							}, null, _parent, _scopeId));
							_push(`</div>`);
						} else return [(0, vue_exports.createVNode)("div", { class: "flex items-center justify-between" }, [(0, vue_exports.createVNode)("div", null, [(0, vue_exports.createVNode)("div", { class: "text-sm font-medium" }, "Link check"), (0, vue_exports.createVNode)("div", { class: "text-xs text-dimmed" }, "Async link extraction on ingest (real backend; stored here)")]), (0, vue_exports.createVNode)(_sfc_main$3, {
							"model-value": (0, vue_exports.unref)(settings).linkCheckEnabled,
							"onUpdate:modelValue": (v) => patchSettings({ linkCheckEnabled: v }, `Link check ${v ? "on" : "off"}`)
						}, null, 8, ["model-value", "onUpdate:modelValue"])])];
					}),
					_: 1
				}, _parent));
				_push(`</section><section><h2 class="text-sm font-semibold text-muted uppercase tracking-wide mb-3">Dev mock tools</h2>`);
				_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$1, { class: "space-y-3" }, {
					default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
						if (_push) {
							_push(`<p class="text-xs text-dimmed"${_scopeId}>This UI is currently backed by the built-in dev mock (app/server/api/v1). These buttons exercise the ingest and bootstrap paths end-to-end.</p><div class="flex flex-wrap gap-2"${_scopeId}>`);
							_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
								icon: "i-lucide-zap",
								variant: "outline",
								color: "neutral",
								label: "Simulate incoming message",
								onClick: simulate
							}, null, _parent, _scopeId));
							_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
								icon: "i-lucide-rotate-ccw",
								variant: "outline",
								color: "error",
								label: "Reset to fresh install",
								onClick: ($event) => wipeOpen.value = true
							}, null, _parent, _scopeId));
							_push(`</div>`);
						} else return [(0, vue_exports.createVNode)("p", { class: "text-xs text-dimmed" }, "This UI is currently backed by the built-in dev mock (app/server/api/v1). These buttons exercise the ingest and bootstrap paths end-to-end."), (0, vue_exports.createVNode)("div", { class: "flex flex-wrap gap-2" }, [(0, vue_exports.createVNode)(_sfc_main$8, {
							icon: "i-lucide-zap",
							variant: "outline",
							color: "neutral",
							label: "Simulate incoming message",
							onClick: simulate
						}), (0, vue_exports.createVNode)(_sfc_main$8, {
							icon: "i-lucide-rotate-ccw",
							variant: "outline",
							color: "error",
							label: "Reset to fresh install",
							onClick: ($event) => wipeOpen.value = true
						}, null, 8, ["onClick"])])];
					}),
					_: 1
				}, _parent));
				_push(`</section><!--]-->`);
			} else if ((0, vue_exports.unref)(loading)) {
				_push(`<div class="space-y-3"><!--[-->`);
				ssrRenderList(3, (i) => {
					_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$4, {
						key: i,
						class: "h-28 w-full rounded-lg"
					}, null, _parent));
				});
				_push(`<!--]--></div>`);
			} else _push(`<!---->`);
			_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$5, {
				open: (0, vue_exports.unref)(wipeOpen),
				"onUpdate:open": ($event) => (0, vue_exports.isRef)(wipeOpen) ? wipeOpen.value = $event : null,
				title: "Reset mock instance?"
			}, {
				body: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
					if (_push) _push(`<p class="text-sm"${_scopeId}> Wipes all users (including you), messages and state, leaving a fresh no-admin instance — the setup wizard will appear. <b${_scopeId}>Dev mock only.</b></p>`);
					else return [(0, vue_exports.createVNode)("p", { class: "text-sm" }, [(0, vue_exports.createTextVNode)(" Wipes all users (including you), messages and state, leaving a fresh no-admin instance — the setup wizard will appear. "), (0, vue_exports.createVNode)("b", null, "Dev mock only.")])];
				}),
				footer: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
					if (_push) {
						_push(`<div class="flex justify-end gap-2 w-full"${_scopeId}>`);
						_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
							color: "neutral",
							variant: "ghost",
							label: "Cancel",
							onClick: ($event) => wipeOpen.value = false
						}, null, _parent, _scopeId));
						_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
							color: "error",
							label: "Reset instance",
							onClick: wipe
						}, null, _parent, _scopeId));
						_push(`</div>`);
					} else return [(0, vue_exports.createVNode)("div", { class: "flex justify-end gap-2 w-full" }, [(0, vue_exports.createVNode)(_sfc_main$8, {
						color: "neutral",
						variant: "ghost",
						label: "Cancel",
						onClick: ($event) => wipeOpen.value = false
					}, null, 8, ["onClick"]), (0, vue_exports.createVNode)(_sfc_main$8, {
						color: "error",
						label: "Reset instance",
						onClick: wipe
					})])];
				}),
				_: 1
			}, _parent));
			_push(`</div>`);
		};
	}
});
// app/pages/admin/settings.vue
var _sfc_setup = settings_vue_vue_type_script_setup_true_lang_default.setup;
settings_vue_vue_type_script_setup_true_lang_default.setup = (props, ctx) => {
	const ssrContext = (0, vue_exports.useSSRContext)();
	(ssrContext.modules || (ssrContext.modules = /* @__PURE__ */ new Set())).add("pages/admin/settings.vue");
	return _sfc_setup ? _sfc_setup(props, ctx) : void 0;
};
var settings_default = settings_vue_vue_type_script_setup_true_lang_default;

export { settings_default as default };
//# sourceMappingURL=settings-nfCDn3pB.mjs.map
