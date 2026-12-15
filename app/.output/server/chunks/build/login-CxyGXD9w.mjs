import { v as vue_exports, ak as useSession, ae as useRoute, f as useToast, s as server_renderer_exports, e as _sfc_main$8, a as ssrRenderList, ai as ssrRenderNuxtLink, aj as NuxtLink, r as renderList, ab as navigateTo } from '../virtual/entry.mjs';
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

// app/pages/login.vue?vue&type=script&setup=true&lang.ts
var login_vue_vue_type_script_setup_true_lang_default = /*@__PURE__*/ (0, vue_exports.defineComponent)({
	__name: "login",
	__ssrInlineRender: true,
	setup(__props) {
		const { login } = useSession();
		const route = useRoute();
		const toast = useToast();
		const email = (0, vue_exports.ref)("");
		const password = (0, vue_exports.ref)("");
		const busy = (0, vue_exports.ref)(false);
		const error = (0, vue_exports.ref)("");
		async function submit() {
			busy.value = true;
			error.value = "";
			try {
				const user = await login(email.value, password.value);
				toast.add({
					title: `Signed in as ${user.email}`,
					color: "success"
				});
				const next = typeof route.query.next === "string" ? route.query.next : "/inbox";
				await navigateTo(next);
			} catch (e) {
				error.value = e.message;
			} finally {
				busy.value = false;
			}
		}
		const demos = [
			{
				label: "Admin",
				email: "admin@mailcollect.dev",
				password: "admin1234"
			},
			{
				label: "Alice (user)",
				email: "alice@acme.dev",
				password: "user1234"
			},
			{
				label: "Bob (user)",
				email: "bob@acme.dev",
				password: "user1234"
			}
		];
		return (_ctx, _push, _parent, _attrs) => {
			_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main, _attrs, {
				default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
					if (_push) {
						_push(`<h1 class="text-lg font-semibold mb-1"${_scopeId}>Sign in</h1><p class="text-sm text-muted mb-4"${_scopeId}> Accounts are created by administrators — there is no self-signup. </p><form class="space-y-3"${_scopeId}>`);
						_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$1, { label: "Email" }, {
							default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
								if (_push) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$2, {
									modelValue: (0, vue_exports.unref)(email),
									"onUpdate:modelValue": ($event) => (0, vue_exports.isRef)(email) ? email.value = $event : null,
									type: "email",
									autocomplete: "username",
									placeholder: "you@team.dev",
									required: "",
									class: "w-full"
								}, null, _parent, _scopeId));
								else return [(0, vue_exports.createVNode)(_sfc_main$2, {
									modelValue: (0, vue_exports.unref)(email),
									"onUpdate:modelValue": ($event) => (0, vue_exports.isRef)(email) ? email.value = $event : null,
									type: "email",
									autocomplete: "username",
									placeholder: "you@team.dev",
									required: "",
									class: "w-full"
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
									autocomplete: "current-password",
									required: "",
									class: "w-full"
								}, null, _parent, _scopeId));
								else return [(0, vue_exports.createVNode)(_sfc_main$2, {
									modelValue: (0, vue_exports.unref)(password),
									"onUpdate:modelValue": ($event) => (0, vue_exports.isRef)(password) ? password.value = $event : null,
									type: "password",
									autocomplete: "current-password",
									required: "",
									class: "w-full"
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
							label: "Sign in"
						}, null, _parent, _scopeId));
						_push(`</form><div class="mt-4 pt-4 border-t border-default"${_scopeId}><div class="text-xs text-dimmed mb-2"${_scopeId}>Demo instance quick-fill:</div><div class="flex flex-wrap gap-2"${_scopeId}><!--[-->`);
						ssrRenderList(demos, (d) => {
							_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
								key: d.email,
								size: "xs",
								variant: "outline",
								color: "neutral",
								label: d.label,
								onClick: ($event) => {
									email.value = d.email;
									password.value = d.password;
								}
							}, null, _parent, _scopeId));
						});
						_push(`<!--]--></div>`);
						_push(ssrRenderNuxtLink(NuxtLink, {
							to: "/inbox",
							class: "block text-sm text-primary mt-4 hover:underline"
						}, {
							default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
								if (_push) _push(` Continue as anonymous → `);
								else return [(0, vue_exports.createTextVNode)(" Continue as anonymous → ")];
							}),
							_: 1
						}, _parent, _scopeId));
						_push(`</div>`);
					} else return [
						(0, vue_exports.createVNode)("h1", { class: "text-lg font-semibold mb-1" }, "Sign in"),
						(0, vue_exports.createVNode)("p", { class: "text-sm text-muted mb-4" }, " Accounts are created by administrators — there is no self-signup. "),
						(0, vue_exports.createVNode)("form", {
							class: "space-y-3",
							onSubmit: (0, vue_exports.withModifiers)(submit, ["prevent"])
						}, [
							(0, vue_exports.createVNode)(_sfc_main$1, { label: "Email" }, {
								default: (0, vue_exports.withCtx)(() => [(0, vue_exports.createVNode)(_sfc_main$2, {
									modelValue: (0, vue_exports.unref)(email),
									"onUpdate:modelValue": ($event) => (0, vue_exports.isRef)(email) ? email.value = $event : null,
									type: "email",
									autocomplete: "username",
									placeholder: "you@team.dev",
									required: "",
									class: "w-full"
								}, null, 8, ["modelValue", "onUpdate:modelValue"])]),
								_: 1
							}),
							(0, vue_exports.createVNode)(_sfc_main$1, { label: "Password" }, {
								default: (0, vue_exports.withCtx)(() => [(0, vue_exports.createVNode)(_sfc_main$2, {
									modelValue: (0, vue_exports.unref)(password),
									"onUpdate:modelValue": ($event) => (0, vue_exports.isRef)(password) ? password.value = $event : null,
									type: "password",
									autocomplete: "current-password",
									required: "",
									class: "w-full"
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
								label: "Sign in"
							}, null, 8, ["loading"])
						], 32),
						(0, vue_exports.createVNode)("div", { class: "mt-4 pt-4 border-t border-default" }, [
							(0, vue_exports.createVNode)("div", { class: "text-xs text-dimmed mb-2" }, "Demo instance quick-fill:"),
							(0, vue_exports.createVNode)("div", { class: "flex flex-wrap gap-2" }, [((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)(vue_exports.Fragment, null, renderList(demos, (d) => {
								return (0, vue_exports.createVNode)(_sfc_main$8, {
									key: d.email,
									size: "xs",
									variant: "outline",
									color: "neutral",
									label: d.label,
									onClick: ($event) => {
										email.value = d.email;
										password.value = d.password;
									}
								}, null, 8, ["label", "onClick"]);
							}), 64))]),
							(0, vue_exports.createVNode)(NuxtLink, {
								to: "/inbox",
								class: "block text-sm text-primary mt-4 hover:underline"
							}, {
								default: (0, vue_exports.withCtx)(() => [(0, vue_exports.createTextVNode)(" Continue as anonymous → ")]),
								_: 1
							})
						])
					];
				}),
				_: 1
			}, _parent));
		};
	}
});
// app/pages/login.vue
var _sfc_setup = login_vue_vue_type_script_setup_true_lang_default.setup;
login_vue_vue_type_script_setup_true_lang_default.setup = (props, ctx) => {
	const ssrContext = (0, vue_exports.useSSRContext)();
	(ssrContext.modules || (ssrContext.modules = /* @__PURE__ */ new Set())).add("pages/login.vue");
	return _sfc_setup ? _sfc_setup(props, ctx) : void 0;
};
var login_default = login_vue_vue_type_script_setup_true_lang_default;

export { login_default as default };
//# sourceMappingURL=login-CxyGXD9w.mjs.map
