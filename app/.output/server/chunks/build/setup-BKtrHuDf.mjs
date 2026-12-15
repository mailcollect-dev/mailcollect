import { v as vue_exports, ak as useSession, f as useToast, s as server_renderer_exports, d as _sfc_main$13, e as _sfc_main$8, al as $fetch$1, ab as navigateTo } from '../virtual/entry.mjs';
import { _ as _sfc_main, a as _sfc_main$1, b as _sfc_main$2 } from './Card-Bt5pEAU2.mjs';
import { _ as _sfc_main$3 } from './Alert-BWMmgL1s.mjs';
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

// app/pages/setup.vue?vue&type=script&setup=true&lang.ts
var setup_vue_vue_type_script_setup_true_lang_default = /*@__PURE__*/ (0, vue_exports.defineComponent)({
	__name: "setup",
	__ssrInlineRender: true,
	setup(__props) {
		const { load: reloadSession } = useSession();
		const toast = useToast();
		const email = (0, vue_exports.ref)("");
		const name = (0, vue_exports.ref)("");
		const password = (0, vue_exports.ref)("");
		const confirm = (0, vue_exports.ref)("");
		const busy = (0, vue_exports.ref)(false);
		const error = (0, vue_exports.ref)("");
		async function submit() {
			error.value = "";
			if (password.value.length < 8) {
				error.value = "Password must be at least 8 characters";
				return;
			}
			if (password.value !== confirm.value) {
				error.value = "Passwords do not match";
				return;
			}
			busy.value = true;
			try {
				await $fetch$1("/api/v1/auth/create-admin", {
					method: "POST",
					body: {
						email: email.value,
						password: password.value,
						name: name.value || void 0
					}
				});
				await reloadSession(true);
				toast.add({
					title: "Admin created — welcome to MailCollect",
					color: "success"
				});
				await navigateTo("/inbox");
			} catch (e) {
				const data = e.data;
				error.value = data?.error?.message ?? e.message;
			} finally {
				busy.value = false;
			}
		}
		return (_ctx, _push, _parent, _attrs) => {
			_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main, _attrs, {
				default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
					if (_push) {
						_push(`<div class="flex items-center gap-2 mb-1"${_scopeId}>`);
						_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$13, {
							name: "i-lucide-wand-sparkles",
							class: "size-5 text-primary"
						}, null, _parent, _scopeId));
						_push(`<h1 class="text-lg font-semibold"${_scopeId}>First-run setup</h1></div><p class="text-sm text-muted mb-4"${_scopeId}> No administrator exists yet. Create the first admin account to finish setup. This wizard is disabled permanently once an admin exists. </p><form class="space-y-3"${_scopeId}>`);
						_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$1, { label: "Admin email" }, {
							default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
								if (_push) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$2, {
									modelValue: (0, vue_exports.unref)(email),
									"onUpdate:modelValue": ($event) => (0, vue_exports.isRef)(email) ? email.value = $event : null,
									type: "email",
									required: "",
									class: "w-full",
									placeholder: "admin@yourteam.dev"
								}, null, _parent, _scopeId));
								else return [(0, vue_exports.createVNode)(_sfc_main$2, {
									modelValue: (0, vue_exports.unref)(email),
									"onUpdate:modelValue": ($event) => (0, vue_exports.isRef)(email) ? email.value = $event : null,
									type: "email",
									required: "",
									class: "w-full",
									placeholder: "admin@yourteam.dev"
								}, null, 8, ["modelValue", "onUpdate:modelValue"])];
							}),
							_: 1
						}, _parent, _scopeId));
						_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$1, { label: "Display name (optional)" }, {
							default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
								if (_push) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$2, {
									modelValue: (0, vue_exports.unref)(name),
									"onUpdate:modelValue": ($event) => (0, vue_exports.isRef)(name) ? name.value = $event : null,
									class: "w-full",
									placeholder: "Ada Root"
								}, null, _parent, _scopeId));
								else return [(0, vue_exports.createVNode)(_sfc_main$2, {
									modelValue: (0, vue_exports.unref)(name),
									"onUpdate:modelValue": ($event) => (0, vue_exports.isRef)(name) ? name.value = $event : null,
									class: "w-full",
									placeholder: "Ada Root"
								}, null, 8, ["modelValue", "onUpdate:modelValue"])];
							}),
							_: 1
						}, _parent, _scopeId));
						_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$1, { label: "Password" }, {
							default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
								if (_push) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$2, {
									modelValue: (0, vue_exports.unref)(password),
									"onUpdate:modelValue": ($event) => (0, vue_exports.isRef)(password) ? password.value = $event : null,
									type: "password",
									required: "",
									class: "w-full",
									autocomplete: "new-password"
								}, null, _parent, _scopeId));
								else return [(0, vue_exports.createVNode)(_sfc_main$2, {
									modelValue: (0, vue_exports.unref)(password),
									"onUpdate:modelValue": ($event) => (0, vue_exports.isRef)(password) ? password.value = $event : null,
									type: "password",
									required: "",
									class: "w-full",
									autocomplete: "new-password"
								}, null, 8, ["modelValue", "onUpdate:modelValue"])];
							}),
							_: 1
						}, _parent, _scopeId));
						_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$1, { label: "Confirm password" }, {
							default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
								if (_push) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$2, {
									modelValue: (0, vue_exports.unref)(confirm),
									"onUpdate:modelValue": ($event) => (0, vue_exports.isRef)(confirm) ? confirm.value = $event : null,
									type: "password",
									required: "",
									class: "w-full",
									autocomplete: "new-password"
								}, null, _parent, _scopeId));
								else return [(0, vue_exports.createVNode)(_sfc_main$2, {
									modelValue: (0, vue_exports.unref)(confirm),
									"onUpdate:modelValue": ($event) => (0, vue_exports.isRef)(confirm) ? confirm.value = $event : null,
									type: "password",
									required: "",
									class: "w-full",
									autocomplete: "new-password"
								}, null, 8, ["modelValue", "onUpdate:modelValue"])];
							}),
							_: 1
						}, _parent, _scopeId));
						if ((0, vue_exports.unref)(error)) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$3, {
							color: "error",
							variant: "subtle",
							icon: "i-lucide-circle-x",
							title: (0, vue_exports.unref)(error)
						}, null, _parent, _scopeId));
						else _push(`<!---->`);
						_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
							type: "submit",
							block: "",
							loading: (0, vue_exports.unref)(busy),
							label: "Create admin & finish setup"
						}, null, _parent, _scopeId));
						_push(`</form>`);
					} else return [
						(0, vue_exports.createVNode)("div", { class: "flex items-center gap-2 mb-1" }, [(0, vue_exports.createVNode)(_sfc_main$13, {
							name: "i-lucide-wand-sparkles",
							class: "size-5 text-primary"
						}), (0, vue_exports.createVNode)("h1", { class: "text-lg font-semibold" }, "First-run setup")]),
						(0, vue_exports.createVNode)("p", { class: "text-sm text-muted mb-4" }, " No administrator exists yet. Create the first admin account to finish setup. This wizard is disabled permanently once an admin exists. "),
						(0, vue_exports.createVNode)("form", {
							class: "space-y-3",
							onSubmit: (0, vue_exports.withModifiers)(submit, ["prevent"])
						}, [
							(0, vue_exports.createVNode)(_sfc_main$1, { label: "Admin email" }, {
								default: (0, vue_exports.withCtx)(() => [(0, vue_exports.createVNode)(_sfc_main$2, {
									modelValue: (0, vue_exports.unref)(email),
									"onUpdate:modelValue": ($event) => (0, vue_exports.isRef)(email) ? email.value = $event : null,
									type: "email",
									required: "",
									class: "w-full",
									placeholder: "admin@yourteam.dev"
								}, null, 8, ["modelValue", "onUpdate:modelValue"])]),
								_: 1
							}),
							(0, vue_exports.createVNode)(_sfc_main$1, { label: "Display name (optional)" }, {
								default: (0, vue_exports.withCtx)(() => [(0, vue_exports.createVNode)(_sfc_main$2, {
									modelValue: (0, vue_exports.unref)(name),
									"onUpdate:modelValue": ($event) => (0, vue_exports.isRef)(name) ? name.value = $event : null,
									class: "w-full",
									placeholder: "Ada Root"
								}, null, 8, ["modelValue", "onUpdate:modelValue"])]),
								_: 1
							}),
							(0, vue_exports.createVNode)(_sfc_main$1, { label: "Password" }, {
								default: (0, vue_exports.withCtx)(() => [(0, vue_exports.createVNode)(_sfc_main$2, {
									modelValue: (0, vue_exports.unref)(password),
									"onUpdate:modelValue": ($event) => (0, vue_exports.isRef)(password) ? password.value = $event : null,
									type: "password",
									required: "",
									class: "w-full",
									autocomplete: "new-password"
								}, null, 8, ["modelValue", "onUpdate:modelValue"])]),
								_: 1
							}),
							(0, vue_exports.createVNode)(_sfc_main$1, { label: "Confirm password" }, {
								default: (0, vue_exports.withCtx)(() => [(0, vue_exports.createVNode)(_sfc_main$2, {
									modelValue: (0, vue_exports.unref)(confirm),
									"onUpdate:modelValue": ($event) => (0, vue_exports.isRef)(confirm) ? confirm.value = $event : null,
									type: "password",
									required: "",
									class: "w-full",
									autocomplete: "new-password"
								}, null, 8, ["modelValue", "onUpdate:modelValue"])]),
								_: 1
							}),
							(0, vue_exports.unref)(error) ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)(_sfc_main$3, {
								key: 0,
								color: "error",
								variant: "subtle",
								icon: "i-lucide-circle-x",
								title: (0, vue_exports.unref)(error)
							}, null, 8, ["title"])) : (0, vue_exports.createCommentVNode)("", true),
							(0, vue_exports.createVNode)(_sfc_main$8, {
								type: "submit",
								block: "",
								loading: (0, vue_exports.unref)(busy),
								label: "Create admin & finish setup"
							}, null, 8, ["loading"])
						], 32)
					];
				}),
				_: 1
			}, _parent));
		};
	}
});
// app/pages/setup.vue
var _sfc_setup = setup_vue_vue_type_script_setup_true_lang_default.setup;
setup_vue_vue_type_script_setup_true_lang_default.setup = (props, ctx) => {
	const ssrContext = (0, vue_exports.useSSRContext)();
	(ssrContext.modules || (ssrContext.modules = /* @__PURE__ */ new Set())).add("pages/setup.vue");
	return _sfc_setup ? _sfc_setup(props, ctx) : void 0;
};
var setup_default = setup_vue_vue_type_script_setup_true_lang_default;

export { setup_default as default };
//# sourceMappingURL=setup-BKtrHuDf.mjs.map
