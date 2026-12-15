import { v as vue_exports, ak as useSession, af as usePrefs, f as useToast, ag as useState, s as server_renderer_exports, _ as _sfc_main$11, a as ssrRenderList, e as _sfc_main$8, r as renderList, g as apiFetch, h as errMessage } from '../virtual/entry.mjs';
import { u as useFolders } from './useFolders-DjPl1377.mjs';
import { _ as _sfc_main, a as _sfc_main$1$1 } from './Card-Bt5pEAU2.mjs';
import { _ as _sfc_main$1 } from './Badge-Dzoqiv7M.mjs';
import { _ as _sfc_main$2 } from './Switch-nK5zmHWY.mjs';
import { _ as _sfc_main$3 } from './Alert-BWMmgL1s.mjs';
import { _ as _sfc_main$4 } from './Skeleton-Boe6eoni.mjs';
import { E as EmptyState_default } from './EmptyState--b54MQF3.mjs';
import { C as ConditionGroupBuilder_default } from './ConditionGroupBuilder--jCm0M7u.mjs';
import { _ as _sfc_main$5 } from './SelectMenu-DBWSLOtR.mjs';
import { S as ShortcutsOverlay_default } from './ShortcutsOverlay-BVeGps-P.mjs';
import { a6 as SHORTCUT_DEFS, X as describeGroup, V as emptyGroup, Z as buildConditionGroup, Y as draftFromConditionGroup } from '../_/nitro.mjs';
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
import './Modal-BX0fuPCi.mjs';
import 'node:crypto';
import 'unhead/server';
import '../_/vue.mjs';
import 'unhead/legacy';
import 'unhead/plugins';
import 'zod';
import 'node:events';
import '@iconify/utils';
import 'consola';

// app/pages/settings.vue?vue&type=script&setup=true&lang.ts
var settings_vue_vue_type_script_setup_true_lang_default = /*@__PURE__*/ (0, vue_exports.defineComponent)({
	__name: "settings",
	__ssrInlineRender: true,
	setup(__props) {
		const { user } = useSession();
		const { prefs, patch } = usePrefs();
		const { folders } = useFolders();
		const toast = useToast();
		const shortcutsOpen = useState("shortcuts-open", () => false);
		const filters = (0, vue_exports.ref)([]);
		const drafts = (0, vue_exports.ref)([]);
		const filtersLoading = (0, vue_exports.ref)(false);
		const filtersError = (0, vue_exports.ref)("");
		const folderItems = (0, vue_exports.computed)(() => folders.value.filter((f) => !f.system).map((f) => ({
			value: f.id,
			label: f.name
		})));
		async function loadFilters() {
			filtersLoading.value = true;
			filtersError.value = "";
			try {
				filters.value = await apiFetch("/api/v1/filters");
				drafts.value = filters.value.map((f) => ({
					id: f.id,
					order: f.order,
					stop: f.stop,
					group: draftFromConditionGroup(f.match),
					actionTypes: f.actions.map((a) => a.type),
					moveToFolderIds: f.actions.flatMap((a) => a.type === "moveTo" ? a.folderIds : []),
					dirty: false
				}));
			} catch (e) {
				filtersError.value = errMessage(e);
			} finally {
				filtersLoading.value = false;
			}
		}
		function addFilter() {
			drafts.value.push({
				id: null,
				order: drafts.value.length,
				stop: false,
				group: emptyGroup(),
				actionTypes: ["markRead"],
				moveToFolderIds: [],
				dirty: true
			});
		}
		function removeFilter(index) {
			const d = drafts.value[index];
			drafts.value.splice(index, 1);
			if (d.id) apiFetch(`/api/v1/filters/${d.id}`, { method: "DELETE" }).catch(() => {});
		}
		function buildActions(d) {
			const actions = [];
			for (const t of d.actionTypes) if (t === "moveTo") {
				if (d.moveToFolderIds.length) actions.push({
					type: "moveTo",
					folderIds: d.moveToFolderIds
				});
			} else actions.push({ type: t });
			return actions;
		}
		async function saveFilter(index) {
			const d = drafts.value[index];
			const built = buildConditionGroup(d.group);
			if (!built.ok) {
				toast.add({
					title: "Invalid conditions",
					description: built.errors.join("; "),
					color: "error"
				});
				return;
			}
			const actions = buildActions(d);
			if (!actions.length) {
				toast.add({
					title: "Pick at least one action",
					color: "error"
				});
				return;
			}
			try {
				if (d.id) await apiFetch(`/api/v1/filters/${d.id}`, {
					method: "PATCH",
					body: {
						order: d.order,
						stop: d.stop,
						match: built.group,
						actions
					}
				});
				else await apiFetch("/api/v1/filters", {
					method: "POST",
					body: {
						order: d.order,
						stop: d.stop,
						match: built.group,
						actions
					}
				});
				toast.add({
					title: "Filter saved",
					color: "success"
				});
				await loadFilters();
			} catch (e) {
				toast.add({
					title: "Save failed",
					description: errMessage(e),
					color: "error"
				});
			}
		}
		async function runFilters() {
			try {
				const res = await apiFetch("/api/v1/filters/run", { method: "POST" });
				toast.add({
					title: `Filters applied to ${res.applied} existing message(s)`,
					color: "success"
				});
			} catch (e) {
				toast.add({
					title: "Run failed",
					description: errMessage(e),
					color: "error"
				});
			}
		}
		const themes = [
			{
				value: "system",
				label: "System"
			},
			{
				value: "light",
				label: "Light"
			},
			{
				value: "dark",
				label: "Dark"
			}
		];
		return (_ctx, _push, _parent, _attrs) => {
			_push(`<!--[--><div class="max-w-3xl mx-auto p-4 pb-16 space-y-8"><h1 class="text-xl font-semibold">Settings</h1><section><h2 class="text-sm font-semibold text-muted uppercase tracking-wide mb-3">Profile</h2>`);
			_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main, null, {
				default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
					if (_push) {
						_push(`<div class="flex items-center gap-4"${_scopeId}>`);
						_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$11, {
							name: (0, vue_exports.unref)(user)?.name ?? (0, vue_exports.unref)(user)?.email ?? "A",
							size: "lg"
						}, null, _parent, _scopeId));
						_push(`<div${_scopeId}><div class="font-medium"${_scopeId}>${(0, server_renderer_exports.ssrInterpolate)((0, vue_exports.unref)(user)?.name ?? "Anonymous (shared identity)")}</div><div class="text-sm text-muted"${_scopeId}>${(0, server_renderer_exports.ssrInterpolate)((0, vue_exports.unref)(user)?.email ?? "unauthenticated")}</div>`);
						_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$1, {
							size: "sm",
							color: (0, vue_exports.unref)(user)?.role === "admin" ? "primary" : "neutral",
							variant: "subtle",
							class: "mt-1"
						}, {
							default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
								if (_push) _push(`${(0, server_renderer_exports.ssrInterpolate)((0, vue_exports.unref)(user)?.role ?? "anonymous")}`);
								else return [(0, vue_exports.createTextVNode)((0, vue_exports.toDisplayString)((0, vue_exports.unref)(user)?.role ?? "anonymous"), 1)];
							}),
							_: 1
						}, _parent, _scopeId));
						_push(`</div></div><p class="text-xs text-dimmed mt-3"${_scopeId}> Profile details and passwords are managed by administrators (Admin → Users). </p>`);
					} else return [(0, vue_exports.createVNode)("div", { class: "flex items-center gap-4" }, [(0, vue_exports.createVNode)(_sfc_main$11, {
						name: (0, vue_exports.unref)(user)?.name ?? (0, vue_exports.unref)(user)?.email ?? "A",
						size: "lg"
					}, null, 8, ["name"]), (0, vue_exports.createVNode)("div", null, [
						(0, vue_exports.createVNode)("div", { class: "font-medium" }, (0, vue_exports.toDisplayString)((0, vue_exports.unref)(user)?.name ?? "Anonymous (shared identity)"), 1),
						(0, vue_exports.createVNode)("div", { class: "text-sm text-muted" }, (0, vue_exports.toDisplayString)((0, vue_exports.unref)(user)?.email ?? "unauthenticated"), 1),
						(0, vue_exports.createVNode)(_sfc_main$1, {
							size: "sm",
							color: (0, vue_exports.unref)(user)?.role === "admin" ? "primary" : "neutral",
							variant: "subtle",
							class: "mt-1"
						}, {
							default: (0, vue_exports.withCtx)(() => [(0, vue_exports.createTextVNode)((0, vue_exports.toDisplayString)((0, vue_exports.unref)(user)?.role ?? "anonymous"), 1)]),
							_: 1
						}, 8, ["color"])
					])]), (0, vue_exports.createVNode)("p", { class: "text-xs text-dimmed mt-3" }, " Profile details and passwords are managed by administrators (Admin → Users). ")];
				}),
				_: 1
			}, _parent));
			_push(`</section><section><h2 class="text-sm font-semibold text-muted uppercase tracking-wide mb-3">Appearance</h2>`);
			_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main, null, {
				default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
					if (_push) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$1$1, { label: "Theme (stored in your profile, persists across devices)" }, {
						default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
							if (_push) {
								_push(`<div class="flex gap-2"${_scopeId}><!--[-->`);
								ssrRenderList(themes, (t) => {
									_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
										key: t.value,
										size: "sm",
										variant: (0, vue_exports.unref)(prefs).theme === t.value ? "solid" : "outline",
										color: (0, vue_exports.unref)(prefs).theme === t.value ? "primary" : "neutral",
										label: t.label,
										onClick: ($event) => (0, vue_exports.unref)(patch)({ theme: t.value })
									}, null, _parent, _scopeId));
								});
								_push(`<!--]--></div>`);
							} else return [(0, vue_exports.createVNode)("div", { class: "flex gap-2" }, [((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)(vue_exports.Fragment, null, renderList(themes, (t) => {
								return (0, vue_exports.createVNode)(_sfc_main$8, {
									key: t.value,
									size: "sm",
									variant: (0, vue_exports.unref)(prefs).theme === t.value ? "solid" : "outline",
									color: (0, vue_exports.unref)(prefs).theme === t.value ? "primary" : "neutral",
									label: t.label,
									onClick: ($event) => (0, vue_exports.unref)(patch)({ theme: t.value })
								}, null, 8, [
									"variant",
									"color",
									"label",
									"onClick"
								]);
							}), 64))])];
						}),
						_: 1
					}, _parent, _scopeId));
					else return [(0, vue_exports.createVNode)(_sfc_main$1$1, { label: "Theme (stored in your profile, persists across devices)" }, {
						default: (0, vue_exports.withCtx)(() => [(0, vue_exports.createVNode)("div", { class: "flex gap-2" }, [((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)(vue_exports.Fragment, null, renderList(themes, (t) => {
							return (0, vue_exports.createVNode)(_sfc_main$8, {
								key: t.value,
								size: "sm",
								variant: (0, vue_exports.unref)(prefs).theme === t.value ? "solid" : "outline",
								color: (0, vue_exports.unref)(prefs).theme === t.value ? "primary" : "neutral",
								label: t.label,
								onClick: ($event) => (0, vue_exports.unref)(patch)({ theme: t.value })
							}, null, 8, [
								"variant",
								"color",
								"label",
								"onClick"
							]);
						}), 64))])]),
						_: 1
					})];
				}),
				_: 1
			}, _parent));
			_push(`</section><section><h2 class="text-sm font-semibold text-muted uppercase tracking-wide mb-3">Keyboard shortcuts</h2>`);
			_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main, null, {
				default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
					if (_push) {
						_push(`<div class="flex items-center justify-between"${_scopeId}><div${_scopeId}><div class="text-sm font-medium"${_scopeId}>Enable mail-client shortcuts</div><div class="text-xs text-dimmed"${_scopeId}>j/k, e, u, s, #, g i, ? — ${(0, server_renderer_exports.ssrInterpolate)((0, vue_exports.unref)(SHORTCUT_DEFS).length)} bindings</div></div>`);
						_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$2, {
							"model-value": (0, vue_exports.unref)(prefs).shortcutsEnabled,
							"onUpdate:modelValue": (v) => (0, vue_exports.unref)(patch)({ shortcutsEnabled: v })
						}, null, _parent, _scopeId));
						_push(`</div>`);
						_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
							class: "mt-3",
							size: "xs",
							variant: "outline",
							color: "neutral",
							label: "View cheatsheet",
							onClick: ($event) => shortcutsOpen.value = true
						}, null, _parent, _scopeId));
					} else return [(0, vue_exports.createVNode)("div", { class: "flex items-center justify-between" }, [(0, vue_exports.createVNode)("div", null, [(0, vue_exports.createVNode)("div", { class: "text-sm font-medium" }, "Enable mail-client shortcuts"), (0, vue_exports.createVNode)("div", { class: "text-xs text-dimmed" }, "j/k, e, u, s, #, g i, ? — " + (0, vue_exports.toDisplayString)((0, vue_exports.unref)(SHORTCUT_DEFS).length) + " bindings", 1)]), (0, vue_exports.createVNode)(_sfc_main$2, {
						"model-value": (0, vue_exports.unref)(prefs).shortcutsEnabled,
						"onUpdate:modelValue": (v) => (0, vue_exports.unref)(patch)({ shortcutsEnabled: v })
					}, null, 8, ["model-value", "onUpdate:modelValue"])]), (0, vue_exports.createVNode)(_sfc_main$8, {
						class: "mt-3",
						size: "xs",
						variant: "outline",
						color: "neutral",
						label: "View cheatsheet",
						onClick: ($event) => shortcutsOpen.value = true
					}, null, 8, ["onClick"])];
				}),
				_: 1
			}, _parent));
			_push(`</section><section><h2 class="text-sm font-semibold text-muted uppercase tracking-wide mb-3">Mailbox</h2>`);
			_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main, { class: "space-y-4" }, {
				default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
					if (_push) {
						_push(`<div class="flex items-center justify-between"${_scopeId}><div${_scopeId}><div class="text-sm font-medium"${_scopeId}>Threaded view (on by default)</div><div class="text-xs text-dimmed"${_scopeId}>Group conversations via In-Reply-To / References</div></div>`);
						_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$2, {
							"model-value": (0, vue_exports.unref)(prefs).threadingEnabled,
							"onUpdate:modelValue": (v) => (0, vue_exports.unref)(patch)({ threadingEnabled: v })
						}, null, _parent, _scopeId));
						_push(`</div><div class="flex items-center justify-between"${_scopeId}><div${_scopeId}><div class="text-sm font-medium"${_scopeId}>Split view (list + preview)</div><div class="text-xs text-dimmed"${_scopeId}>Desktop only; remembered per profile</div></div>`);
						_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$2, {
							"model-value": (0, vue_exports.unref)(prefs).splitView,
							"onUpdate:modelValue": (v) => (0, vue_exports.unref)(patch)({ splitView: v })
						}, null, _parent, _scopeId));
						_push(`</div><div class="flex items-center justify-between"${_scopeId}><div${_scopeId}><div class="text-sm font-medium"${_scopeId}>Last message tab</div><div class="text-xs text-dimmed"${_scopeId}>Remembered: ${(0, server_renderer_exports.ssrInterpolate)((0, vue_exports.unref)(prefs).lastMessageTab.toUpperCase())}</div></div></div>`);
					} else return [
						(0, vue_exports.createVNode)("div", { class: "flex items-center justify-between" }, [(0, vue_exports.createVNode)("div", null, [(0, vue_exports.createVNode)("div", { class: "text-sm font-medium" }, "Threaded view (on by default)"), (0, vue_exports.createVNode)("div", { class: "text-xs text-dimmed" }, "Group conversations via In-Reply-To / References")]), (0, vue_exports.createVNode)(_sfc_main$2, {
							"model-value": (0, vue_exports.unref)(prefs).threadingEnabled,
							"onUpdate:modelValue": (v) => (0, vue_exports.unref)(patch)({ threadingEnabled: v })
						}, null, 8, ["model-value", "onUpdate:modelValue"])]),
						(0, vue_exports.createVNode)("div", { class: "flex items-center justify-between" }, [(0, vue_exports.createVNode)("div", null, [(0, vue_exports.createVNode)("div", { class: "text-sm font-medium" }, "Split view (list + preview)"), (0, vue_exports.createVNode)("div", { class: "text-xs text-dimmed" }, "Desktop only; remembered per profile")]), (0, vue_exports.createVNode)(_sfc_main$2, {
							"model-value": (0, vue_exports.unref)(prefs).splitView,
							"onUpdate:modelValue": (v) => (0, vue_exports.unref)(patch)({ splitView: v })
						}, null, 8, ["model-value", "onUpdate:modelValue"])]),
						(0, vue_exports.createVNode)("div", { class: "flex items-center justify-between" }, [(0, vue_exports.createVNode)("div", null, [(0, vue_exports.createVNode)("div", { class: "text-sm font-medium" }, "Last message tab"), (0, vue_exports.createVNode)("div", { class: "text-xs text-dimmed" }, "Remembered: " + (0, vue_exports.toDisplayString)((0, vue_exports.unref)(prefs).lastMessageTab.toUpperCase()), 1)])])
					];
				}),
				_: 1
			}, _parent));
			_push(`</section><section><div class="flex items-center justify-between mb-3"><h2 class="text-sm font-semibold text-muted uppercase tracking-wide">My filters</h2><div class="flex gap-2">`);
			_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
				size: "xs",
				variant: "outline",
				color: "neutral",
				icon: "i-lucide-play",
				label: "Run on existing",
				onClick: runFilters
			}, null, _parent));
			_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
				size: "xs",
				icon: "i-lucide-plus",
				label: "Add filter",
				onClick: addFilter
			}, null, _parent));
			_push(`</div></div>`);
			if ((0, vue_exports.unref)(filtersError)) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$3, {
				color: "error",
				variant: "subtle",
				icon: "i-lucide-triangle-alert",
				title: "Could not load filters",
				description: (0, vue_exports.unref)(filtersError),
				class: "mb-3"
			}, null, _parent));
			else _push(`<!---->`);
			if ((0, vue_exports.unref)(filtersLoading)) {
				_push(`<div class="space-y-3"><!--[-->`);
				ssrRenderList(2, (i) => {
					_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$4, {
						key: i,
						class: "h-40 w-full rounded-lg"
					}, null, _parent));
				});
				_push(`<!--]--></div>`);
			} else if (!(0, vue_exports.unref)(drafts).length) _push((0, server_renderer_exports.ssrRenderComponent)(EmptyState_default, {
				icon: "i-lucide-filter",
				color: "neutral",
				title: "No filters",
				description: "Filters run automatically on new visible messages: mark read, move to label, star, or delete."
			}, null, _parent));
			else _push(`<!---->`);
			_push(`<!--[-->`);
			ssrRenderList((0, vue_exports.unref)(drafts), (d, i) => {
				_push(`<div class="mb-4">`);
				_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main, null, {
					default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
						if (_push) {
							_push(`<div class="flex items-center justify-between mb-3"${_scopeId}><div class="text-sm font-medium"${_scopeId}>Filter #${(0, server_renderer_exports.ssrInterpolate)(d.order + 1)}</div><div class="flex items-center gap-2"${_scopeId}>`);
							_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$2, {
								size: "sm",
								"model-value": d.stop,
								color: "warning",
								"onUpdate:modelValue": (v) => {
									d.stop = v;
									d.dirty = true;
								}
							}, null, _parent, _scopeId));
							_push(`<span class="text-xs text-dimmed"${_scopeId}>stop</span>`);
							_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
								icon: "i-lucide-trash-2",
								size: "xs",
								color: "error",
								variant: "ghost",
								"aria-label": "Delete filter",
								onClick: ($event) => removeFilter(i)
							}, null, _parent, _scopeId));
							_push(`</div></div><div class="text-xs text-dimmed mb-1"${_scopeId}>If</div>`);
							_push((0, server_renderer_exports.ssrRenderComponent)(ConditionGroupBuilder_default, {
								modelValue: d.group,
								"onUpdate:modelValue": ($event) => d.group = $event
							}, null, _parent, _scopeId));
							_push(`<div class="text-xs text-dimmed mt-3 mb-1"${_scopeId}>Then</div><div class="flex flex-wrap gap-2"${_scopeId}><!--[-->`);
							ssrRenderList([
								"markRead",
								"star",
								"moveTo",
								"delete"
							], (a) => {
								_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
									key: a,
									size: "xs",
									variant: d.actionTypes.includes(a) ? "solid" : "outline",
									color: d.actionTypes.includes(a) ? "primary" : "neutral",
									label: a === "markRead" ? "Mark read" : a === "star" ? "Star" : a === "moveTo" ? "Move to label" : "Delete",
									onClick: ($event) => {
										d.actionTypes = d.actionTypes.includes(a) ? d.actionTypes.filter((x) => x !== a) : [...d.actionTypes, a];
										d.dirty = true;
									}
								}, null, _parent, _scopeId));
							});
							_push(`<!--]--></div>`);
							if (d.actionTypes.includes("moveTo")) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$5, {
								modelValue: d.moveToFolderIds,
								"onUpdate:modelValue": ($event) => d.moveToFolderIds = $event,
								items: (0, vue_exports.unref)(folderItems),
								"value-key": "value",
								"label-key": "label",
								multiple: "",
								placeholder: "Choose labels…",
								class: "mt-2 w-full sm:w-72"
							}, null, _parent, _scopeId));
							else _push(`<!---->`);
							_push(`<div class="flex items-center justify-between mt-3"${_scopeId}><div class="text-xs text-dimmed truncate max-w-[60%]"${_scopeId}>${(0, server_renderer_exports.ssrInterpolate)((0, vue_exports.unref)(describeGroup)(d.group))}</div>`);
							_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
								size: "sm",
								label: d.id ? "Save" : "Create",
								onClick: ($event) => saveFilter(i)
							}, null, _parent, _scopeId));
							_push(`</div>`);
						} else return [
							(0, vue_exports.createVNode)("div", { class: "flex items-center justify-between mb-3" }, [(0, vue_exports.createVNode)("div", { class: "text-sm font-medium" }, "Filter #" + (0, vue_exports.toDisplayString)(d.order + 1), 1), (0, vue_exports.createVNode)("div", { class: "flex items-center gap-2" }, [
								(0, vue_exports.createVNode)(_sfc_main$2, {
									size: "sm",
									"model-value": d.stop,
									color: "warning",
									"onUpdate:modelValue": (v) => {
										d.stop = v;
										d.dirty = true;
									}
								}, null, 8, ["model-value", "onUpdate:modelValue"]),
								(0, vue_exports.createVNode)("span", { class: "text-xs text-dimmed" }, "stop"),
								(0, vue_exports.createVNode)(_sfc_main$8, {
									icon: "i-lucide-trash-2",
									size: "xs",
									color: "error",
									variant: "ghost",
									"aria-label": "Delete filter",
									onClick: ($event) => removeFilter(i)
								}, null, 8, ["onClick"])
							])]),
							(0, vue_exports.createVNode)("div", { class: "text-xs text-dimmed mb-1" }, "If"),
							(0, vue_exports.createVNode)(ConditionGroupBuilder_default, {
								modelValue: d.group,
								"onUpdate:modelValue": ($event) => d.group = $event
							}, null, 8, ["modelValue", "onUpdate:modelValue"]),
							(0, vue_exports.createVNode)("div", { class: "text-xs text-dimmed mt-3 mb-1" }, "Then"),
							(0, vue_exports.createVNode)("div", { class: "flex flex-wrap gap-2" }, [((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)(vue_exports.Fragment, null, renderList([
								"markRead",
								"star",
								"moveTo",
								"delete"
							], (a) => {
								return (0, vue_exports.createVNode)(_sfc_main$8, {
									key: a,
									size: "xs",
									variant: d.actionTypes.includes(a) ? "solid" : "outline",
									color: d.actionTypes.includes(a) ? "primary" : "neutral",
									label: a === "markRead" ? "Mark read" : a === "star" ? "Star" : a === "moveTo" ? "Move to label" : "Delete",
									onClick: ($event) => {
										d.actionTypes = d.actionTypes.includes(a) ? d.actionTypes.filter((x) => x !== a) : [...d.actionTypes, a];
										d.dirty = true;
									}
								}, null, 8, [
									"variant",
									"color",
									"label",
									"onClick"
								]);
							}), 64))]),
							d.actionTypes.includes("moveTo") ? ((0, vue_exports.openBlock)(), (0, vue_exports.createBlock)(_sfc_main$5, {
								key: 0,
								modelValue: d.moveToFolderIds,
								"onUpdate:modelValue": ($event) => d.moveToFolderIds = $event,
								items: (0, vue_exports.unref)(folderItems),
								"value-key": "value",
								"label-key": "label",
								multiple: "",
								placeholder: "Choose labels…",
								class: "mt-2 w-full sm:w-72"
							}, null, 8, [
								"modelValue",
								"onUpdate:modelValue",
								"items"
							])) : (0, vue_exports.createCommentVNode)("", true),
							(0, vue_exports.createVNode)("div", { class: "flex items-center justify-between mt-3" }, [(0, vue_exports.createVNode)("div", { class: "text-xs text-dimmed truncate max-w-[60%]" }, (0, vue_exports.toDisplayString)((0, vue_exports.unref)(describeGroup)(d.group)), 1), (0, vue_exports.createVNode)(_sfc_main$8, {
								size: "sm",
								label: d.id ? "Save" : "Create",
								onClick: ($event) => saveFilter(i)
							}, null, 8, ["label", "onClick"])])
						];
					}),
					_: 2
				}, _parent));
				_push(`</div>`);
			});
			_push(`<!--]--></section></div>`);
			_push((0, server_renderer_exports.ssrRenderComponent)(ShortcutsOverlay_default, null, null, _parent));
			_push(`<!--]-->`);
		};
	}
});
// app/pages/settings.vue
var _sfc_setup = settings_vue_vue_type_script_setup_true_lang_default.setup;
settings_vue_vue_type_script_setup_true_lang_default.setup = (props, ctx) => {
	const ssrContext = (0, vue_exports.useSSRContext)();
	(ssrContext.modules || (ssrContext.modules = /* @__PURE__ */ new Set())).add("pages/settings.vue");
	return _sfc_setup ? _sfc_setup(props, ctx) : void 0;
};
var settings_default = settings_vue_vue_type_script_setup_true_lang_default;

export { settings_default as default };
//# sourceMappingURL=settings-BWFTx7ms.mjs.map
