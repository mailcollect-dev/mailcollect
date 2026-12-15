import { u as useMessages } from './useMessages-Cz5lclc2.mjs';
import { v as vue_exports, af as usePrefs, f as useToast, ag as useState, ae as useRoute, ah as useRouter, s as server_renderer_exports, e as _sfc_main$8, ab as navigateTo, g as apiFetch, a as ssrRenderList, d as _sfc_main$13, _ as _sfc_main$11 } from '../virtual/entry.mjs';
import { u as useFolders } from './useFolders-DjPl1377.mjs';
import { _ as _sfc_main } from './Skeleton-Boe6eoni.mjs';
import { _ as _sfc_main$1 } from './Alert-BWMmgL1s.mjs';
import { E as EmptyState_default } from './EmptyState--b54MQF3.mjs';
import { _ as _sfc_main$2 } from './Badge-Dzoqiv7M.mjs';
import { a2 as displayName, a3 as formatDate, a4 as formatRelative, a5 as initials, a1 as formatSize } from '../_/nitro.mjs';
import { M as MessageView_default } from './MessageView-BNTakTQc.mjs';
import { S as ShortcutsOverlay_default } from './ShortcutsOverlay-BVeGps-P.mjs';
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
import 'node:crypto';
import 'unhead/server';
import '../_/vue.mjs';
import 'unhead/legacy';
import 'unhead/plugins';
import 'zod';
import 'node:events';
import '@iconify/utils';
import 'consola';
import './Modal-BX0fuPCi.mjs';

// app/composables/useLiveUpdates.ts
function useLiveUpdates() {
	const mode = useState("live-mode", () => "off");
	const lastSeq = useState("live-seq", () => 0);
	let ws = null;
	let pollTimer = null;
	async function pollOnce(handler) {
		try {
			const res = await apiFetch("/api/v1/live/events", { query: { since: lastSeq.value } });
			lastSeq.value = res.nextSeq;
			for (const ev of res.events) {
				if (ev.event.type === "state_changed" && ev.event.messageId === "__hello__") continue;
				handler(ev.event);
			}
		} catch {}
	}
	function start(handler) {}
	function stop() {
		ws?.close();
		ws = null;
		if (pollTimer) clearInterval(pollTimer);
		pollTimer = null;
		mode.value = "off";
	}
	return {
		mode,
		start,
		stop,
		pollOnce
	};
}
// app/components/ThreadRow.vue?vue&type=script&setup=true&lang.ts
var ThreadRow_vue_vue_type_script_setup_true_lang_default = /*@__PURE__*/ (0, vue_exports.defineComponent)({
	__name: "ThreadRow",
	__ssrInlineRender: true,
	props: {
		thread: {},
		selectedId: {},
		expanded: { type: Boolean }
	},
	emits: ["select", "toggle"],
	setup(__props, { emit: __emit }) {
		const props = __props;
		const latest = (0, vue_exports.computed)(() => props.thread.messages[props.thread.messages.length - 1]);
		const participants = (0, vue_exports.computed)(() => {
			const seen = /* @__PURE__ */ new Set();
			for (const m of props.thread.messages) seen.add(displayName(m.from));
			return [...seen].slice(0, 3).join(", ");
		});
		return (_ctx, _push, _parent, _attrs) => {
			_push(`<div${(0, server_renderer_exports.ssrRenderAttrs)((0, vue_exports.mergeProps)({ class: "border-b border-default/60" }, _attrs))}><button class="${(0, server_renderer_exports.ssrRenderClass)([__props.expanded ? "bg-elevated/40" : "", "w-full text-left px-3 py-2.5 hover:bg-elevated/50 transition-colors flex items-center gap-2"])}">`);
			_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$13, {
				name: __props.expanded ? "i-lucide-chevron-down" : "i-lucide-chevron-right",
				class: "size-4 text-dimmed shrink-0"
			}, null, _parent));
			_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$13, {
				name: "i-lucide-messages-square",
				class: "size-4 text-dimmed shrink-0"
			}, null, _parent));
			_push(`<span class="${(0, server_renderer_exports.ssrRenderClass)([__props.thread.unreadCount ? "font-semibold" : "text-muted", "text-sm truncate flex-1"])}">${(0, server_renderer_exports.ssrInterpolate)(__props.thread.subject || "(no subject)")}</span>`);
			if (__props.thread.unreadCount) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$2, {
				color: "neutral",
				variant: "subtle",
				size: "sm"
			}, {
				default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
					if (_push) _push(`${(0, server_renderer_exports.ssrInterpolate)(__props.thread.unreadCount)} new`);
					else return [(0, vue_exports.createTextVNode)((0, vue_exports.toDisplayString)(__props.thread.unreadCount) + " new", 1)];
				}),
				_: 1
			}, _parent));
			else _push(`<!---->`);
			_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$2, {
				color: "neutral",
				variant: "ghost",
				size: "sm"
			}, {
				default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
					if (_push) _push(`${(0, server_renderer_exports.ssrInterpolate)(__props.thread.messages.length)}`);
					else return [(0, vue_exports.createTextVNode)((0, vue_exports.toDisplayString)(__props.thread.messages.length), 1)];
				}),
				_: 1
			}, _parent));
			_push(`<span class="text-xs text-dimmed shrink-0">${(0, server_renderer_exports.ssrInterpolate)((0, vue_exports.unref)(formatDate)((0, vue_exports.unref)(latest).receivedAt))}</span></button>`);
			if (__props.expanded) {
				_push(`<div class="pb-1"><!--[-->`);
				ssrRenderList(__props.thread.messages, (m) => {
					_push(`<div role="button" tabindex="0" class="${(0, server_renderer_exports.ssrRenderClass)([__props.selectedId === m.id ? "bg-primary/10" : "", "flex items-center gap-2 pl-11 pr-3 py-1.5 cursor-pointer text-sm hover:bg-elevated/50"])}"><span class="${(0, server_renderer_exports.ssrRenderClass)([m.read ? "bg-transparent" : "bg-primary", "size-1.5 rounded-full shrink-0"])}"></span><span class="w-28 truncate text-muted shrink-0">${(0, server_renderer_exports.ssrInterpolate)((0, vue_exports.unref)(displayName)(m.from))}</span><span class="flex-1 truncate text-muted">${(0, server_renderer_exports.ssrInterpolate)(m.snippet)}</span><span class="text-xs text-dimmed shrink-0">${(0, server_renderer_exports.ssrInterpolate)((0, vue_exports.unref)(formatRelative)(m.receivedAt))}</span></div>`);
				});
				_push(`<!--]--><div class="pl-11 pr-3 pt-1 text-[11px] text-dimmed">${(0, server_renderer_exports.ssrInterpolate)((0, vue_exports.unref)(participants))}</div></div>`);
			} else _push(`<!---->`);
			_push(`</div>`);
		};
	}
});
// app/components/ThreadRow.vue
var _sfc_setup$3 = ThreadRow_vue_vue_type_script_setup_true_lang_default.setup;
ThreadRow_vue_vue_type_script_setup_true_lang_default.setup = (props, ctx) => {
	const ssrContext = (0, vue_exports.useSSRContext)();
	(ssrContext.modules || (ssrContext.modules = /* @__PURE__ */ new Set())).add("components/ThreadRow.vue");
	return _sfc_setup$3 ? _sfc_setup$3(props, ctx) : void 0;
};
var ThreadRow_default = Object.assign(ThreadRow_vue_vue_type_script_setup_true_lang_default, { __name: "ThreadRow" });
// app/components/MessageRow.vue?vue&type=script&setup=true&lang.ts
var MessageRow_vue_vue_type_script_setup_true_lang_default = /*@__PURE__*/ (0, vue_exports.defineComponent)({
	__name: "MessageRow",
	__ssrInlineRender: true,
	props: {
		message: {},
		selected: { type: Boolean },
		folderNames: {}
	},
	emits: ["select", "star"],
	setup(__props, { emit: __emit }) {
		const props = __props;
		const emit = __emit;
		const time = (0, vue_exports.computed)(() => formatDate(props.message.receivedAt));
		const labels = (0, vue_exports.computed)(() => props.folderNames ? props.message.folderIds.map((id) => props.folderNames?.[id]).filter(Boolean) : []);
		return (_ctx, _push, _parent, _attrs) => {
			_push(`<div${(0, server_renderer_exports.ssrRenderAttrs)((0, vue_exports.mergeProps)({
				role: "button",
				tabindex: "0",
				class: ["group w-full text-left px-3 py-2.5 border-b border-default/60 cursor-pointer transition-colors flex gap-2.5", [__props.selected ? "bg-primary/10" : "hover:bg-elevated/50", !__props.message.read ? "" : "opacity-80"]]
			}, _attrs))}><div class="flex flex-col items-center gap-1 pt-0.5 w-8 shrink-0">`);
			_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$11, {
				name: (0, vue_exports.unref)(initials)(__props.message.from),
				size: "sm",
				class: __props.message.read ? "grayscale" : ""
			}, null, _parent));
			if (!__props.message.read) _push(`<span class="size-1.5 rounded-full bg-primary -mt-1" aria-label="unread"></span>`);
			else _push(`<!---->`);
			_push(`</div><div class="min-w-0 flex-1"><div class="flex items-baseline gap-2"><span class="${(0, server_renderer_exports.ssrRenderClass)([__props.message.read ? "text-muted" : "font-semibold text-default", "text-sm truncate flex-1"])}">${(0, server_renderer_exports.ssrInterpolate)((0, vue_exports.unref)(displayName)(__props.message.from))}</span><span class="text-xs text-dimmed shrink-0">${(0, server_renderer_exports.ssrInterpolate)((0, vue_exports.unref)(time))}</span></div><div class="${(0, server_renderer_exports.ssrRenderClass)([__props.message.read ? "text-muted" : "text-default", "text-sm truncate"])}">${(0, server_renderer_exports.ssrInterpolate)(__props.message.subject || "(no subject)")} `);
			if (__props.message.hasAttachments) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$13, {
				name: "i-lucide-paperclip",
				class: "size-3.5 inline text-dimmed",
				"aria-label": "has attachments"
			}, null, _parent));
			else _push(`<!---->`);
			_push(`</div><div class="text-xs text-dimmed truncate flex items-center gap-2"><span class="truncate">${(0, server_renderer_exports.ssrInterpolate)(__props.message.snippet)}</span><span class="shrink-0">${(0, server_renderer_exports.ssrInterpolate)((0, vue_exports.unref)(formatSize)(__props.message.size))}</span></div>`);
			if ((0, vue_exports.unref)(labels).length) {
				_push(`<div class="flex gap-1 mt-1 flex-wrap"><!--[-->`);
				ssrRenderList((0, vue_exports.unref)(labels), (l) => {
					_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$2, {
						key: l,
						size: "sm",
						variant: "subtle",
						color: "neutral"
					}, {
						default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
							if (_push) _push(`${(0, server_renderer_exports.ssrInterpolate)(l)}`);
							else return [(0, vue_exports.createTextVNode)((0, vue_exports.toDisplayString)(l), 1)];
						}),
						_: 2
					}, _parent));
				});
				_push(`<!--]--></div>`);
			} else _push(`<!---->`);
			_push(`</div>`);
			_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
				icon: __props.message.starred ? "i-lucide-star" : "i-lucide-star",
				size: "xs",
				class: "shrink-0 self-start",
				color: __props.message.starred ? "warning" : "neutral",
				variant: __props.message.starred ? "solid" : "ghost",
				"aria-label": __props.message.starred ? "Unstar" : "Star",
				onClick: ($event) => emit("star")
			}, null, _parent));
			_push(`</div>`);
		};
	}
});
// app/components/MessageRow.vue
var _sfc_setup$2 = MessageRow_vue_vue_type_script_setup_true_lang_default.setup;
MessageRow_vue_vue_type_script_setup_true_lang_default.setup = (props, ctx) => {
	const ssrContext = (0, vue_exports.useSSRContext)();
	(ssrContext.modules || (ssrContext.modules = /* @__PURE__ */ new Set())).add("components/MessageRow.vue");
	return _sfc_setup$2 ? _sfc_setup$2(props, ctx) : void 0;
};
var MessageRow_default = Object.assign(MessageRow_vue_vue_type_script_setup_true_lang_default, { __name: "MessageRow" });
// app/components/MessageList.vue?vue&type=script&setup=true&lang.ts
var MessageList_vue_vue_type_script_setup_true_lang_default = /*@__PURE__*/ (0, vue_exports.defineComponent)({
	__name: "MessageList",
	__ssrInlineRender: true,
	props: { selectedId: {} },
	emits: ["select", "star"],
	setup(__props, { emit: __emit }) {
		const emit = __emit;
		const { items, threads, loading, error, total, threading, load, folder, q } = useMessages();
		const { folders } = useFolders();
		const folderNames = (0, vue_exports.computed)(() => {
			const map = {};
			for (const f of folders.value) map[f.id] = f.name;
			return map;
		});
		const expanded = useState("threads-expanded", () => /* @__PURE__ */ new Set());
		function isExpanded(id) {
			return expanded.value.has(id);
		}
		function toggle(id) {
			const next = new Set(expanded.value);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			expanded.value = next;
		}
		return (_ctx, _push, _parent, _attrs) => {
			_push(`<div${(0, server_renderer_exports.ssrRenderAttrs)((0, vue_exports.mergeProps)({ class: "flex flex-col h-full" }, _attrs))}>`);
			if ((0, vue_exports.unref)(loading)) {
				_push(`<div class="p-3 space-y-3" aria-busy="true" aria-label="Loading messages"><!--[-->`);
				ssrRenderList(6, (i) => {
					_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main, {
						key: i,
						class: "h-16 w-full rounded-lg"
					}, null, _parent));
				});
				_push(`<!--]--></div>`);
			} else if ((0, vue_exports.unref)(error)) {
				_push(`<div class="p-4">`);
				_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$1, {
					color: "error",
					variant: "subtle",
					icon: "i-lucide-triangle-alert",
					title: "Could not load messages",
					description: (0, vue_exports.unref)(error)
				}, {
					actions: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
						if (_push) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
							size: "xs",
							variant: "outline",
							color: "error",
							onClick: (0, vue_exports.unref)(load)
						}, {
							default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
								if (_push) _push(`Retry`);
								else return [(0, vue_exports.createTextVNode)("Retry")];
							}),
							_: 1
						}, _parent, _scopeId));
						else return [(0, vue_exports.createVNode)(_sfc_main$8, {
							size: "xs",
							variant: "outline",
							color: "error",
							onClick: (0, vue_exports.unref)(load)
						}, {
							default: (0, vue_exports.withCtx)(() => [(0, vue_exports.createTextVNode)("Retry")]),
							_: 1
						}, 8, ["onClick"])];
					}),
					_: 1
				}, _parent));
				_push(`</div>`);
			} else if (!(0, vue_exports.unref)(items).length && !(0, vue_exports.unref)(threads).length) _push((0, server_renderer_exports.ssrRenderComponent)(EmptyState_default, {
				color: "neutral",
				title: (0, vue_exports.unref)(q) ? "No results" : (0, vue_exports.unref)(folder) === "starred" ? "Nothing starred" : (0, vue_exports.unref)(folder) === "archive" ? "Archive is empty" : "Inbox zero",
				description: (0, vue_exports.unref)(q) ? `Nothing matches “${(0, vue_exports.unref)(q)}”.` : "Messages captured by MailCollect appear here. Try the simulate button in the top bar.",
				icon: "i-lucide-inbox",
				class: "py-16"
			}, {
				actions: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
					if (_push) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
						size: "sm",
						variant: "soft",
						color: "neutral",
						label: "Refresh",
						icon: "i-lucide-rotate-cw",
						onClick: (0, vue_exports.unref)(load)
					}, null, _parent, _scopeId));
					else return [(0, vue_exports.createVNode)(_sfc_main$8, {
						size: "sm",
						variant: "soft",
						color: "neutral",
						label: "Refresh",
						icon: "i-lucide-rotate-cw",
						onClick: (0, vue_exports.unref)(load)
					}, null, 8, ["onClick"])];
				}),
				_: 1
			}, _parent));
			else {
				_push(`<div class="overflow-y-auto" role="list">`);
				if ((0, vue_exports.unref)(threading)) {
					_push(`<!--[-->`);
					ssrRenderList((0, vue_exports.unref)(threads), (t) => {
						_push((0, server_renderer_exports.ssrRenderComponent)(ThreadRow_default, {
							key: t.id,
							thread: t,
							"selected-id": __props.selectedId,
							expanded: isExpanded(t.id),
							onToggle: ($event) => toggle(t.id),
							onSelect: (id) => emit("select", id)
						}, null, _parent));
					});
					_push(`<!--]-->`);
				} else {
					_push(`<!--[-->`);
					ssrRenderList((0, vue_exports.unref)(items), (m) => {
						_push((0, server_renderer_exports.ssrRenderComponent)(MessageRow_default, {
							key: m.id,
							message: m,
							selected: m.id === __props.selectedId,
							"folder-names": (0, vue_exports.unref)(folderNames),
							onSelect: ($event) => emit("select", m.id),
							onStar: ($event) => emit("star", m.id)
						}, null, _parent));
					});
					_push(`<!--]-->`);
				}
				_push(`<div class="p-3 text-xs text-dimmed text-center">${(0, server_renderer_exports.ssrInterpolate)((0, vue_exports.unref)(total))} message${(0, server_renderer_exports.ssrInterpolate)((0, vue_exports.unref)(total) === 1 ? "" : "s")}</div></div>`);
			}
			_push(`</div>`);
		};
	}
});
// app/components/MessageList.vue
var _sfc_setup$1 = MessageList_vue_vue_type_script_setup_true_lang_default.setup;
MessageList_vue_vue_type_script_setup_true_lang_default.setup = (props, ctx) => {
	const ssrContext = (0, vue_exports.useSSRContext)();
	(ssrContext.modules || (ssrContext.modules = /* @__PURE__ */ new Set())).add("components/MessageList.vue");
	return _sfc_setup$1 ? _sfc_setup$1(props, ctx) : void 0;
};
var MessageList_default = Object.assign(MessageList_vue_vue_type_script_setup_true_lang_default, { __name: "MessageList" });
// app/pages/inbox.vue?vue&type=script&setup=true&lang.ts
var inbox_vue_vue_type_script_setup_true_lang_default = /*@__PURE__*/ (0, vue_exports.defineComponent)({
	__name: "inbox",
	__ssrInlineRender: true,
	setup(__props) {
		const msgs = useMessages();
		const { prefs, patch } = usePrefs();
		const { refresh: refreshFolders } = useFolders();
		useLiveUpdates();
		const toast = useToast();
		const shortcutsOpen = useState("shortcuts-open", () => false);
		const route = useRoute();
		const selectedId = (0, vue_exports.ref)(typeof route.query.m === "string" ? route.query.m : null);
		const folderLabel = (0, vue_exports.computed)(() => {
			if (msgs.q.value) return `Search: “${msgs.q.value}”`;
			const f = msgs.folder.value;
			return f.charAt(0).toUpperCase() + f.slice(1);
		});
		(0, vue_exports.watch)([
			msgs.folder,
			msgs.q,
			msgs.threading
		], () => {
			selectedId.value = null;
			msgs.load();
		});
		function isDesktop() {
			return (void 0).matchMedia("(min-width: 1024px)").matches;
		}
		async function select(id) {
			selectedId.value = id;
			if (id && isDesktop()) await router.replace({ query: {
				...route.query,
				m: id
			} });
		}
		const router = useRouter();
		function openMessage(id) {
			if (isDesktop() && prefs.value.splitView) select(id);
			else navigateTo(`/messages/${id}`);
		}
		async function act(fn, successTitle) {
			if (!selectedId.value) {
				toast.add({
					title: "Select a message first",
					color: "info"
				});
				return;
			}
			try {
				await fn();
				if (successTitle) ;
			} catch (e) {
				toast.add({
					title: "Action failed",
					description: e.message,
					color: "error"
				});
			}
		}
		function toggleThreads() {
			patch({ threadingEnabled: !prefs.value.threadingEnabled });
		}
		function toggleSplit() {
			patch({ splitView: !prefs.value.splitView });
		}
		return (_ctx, _push, _parent, _attrs) => {
			_push(`<!--[--><div class="flex flex-col h-[calc(100vh-3.5rem)]"><div class="flex items-center gap-2 px-3 py-2 border-b border-default flex-wrap"><h1 class="text-sm font-semibold mr-1">${(0, server_renderer_exports.ssrInterpolate)((0, vue_exports.unref)(folderLabel))}</h1>`);
			_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
				size: "xs",
				variant: "ghost",
				color: "neutral",
				icon: (0, vue_exports.unref)(prefs).threadingEnabled ? "i-lucide-git-merge" : "i-lucide-list",
				label: (0, vue_exports.unref)(prefs).threadingEnabled ? "Threaded" : "Flat",
				title: `Toggle threading (t)`,
				onClick: toggleThreads
			}, null, _parent));
			_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
				size: "xs",
				variant: "ghost",
				color: "neutral",
				icon: "i-lucide-columns-2",
				label: (0, vue_exports.unref)(prefs).splitView ? "Split on" : "Split off",
				class: "hidden lg:inline-flex",
				onClick: toggleSplit
			}, null, _parent));
			if ((0, vue_exports.unref)(msgs).newCount.value) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
				size: "xs",
				color: "primary",
				variant: "soft",
				icon: "i-lucide-sparkles",
				label: `${(0, vue_exports.unref)(msgs).newCount.value} new — refresh`,
				class: "ml-auto",
				onClick: ($event) => {
					(0, vue_exports.unref)(msgs).load();
					(0, vue_exports.unref)(refreshFolders)();
				}
			}, null, _parent));
			else _push(`<!---->`);
			_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
				size: "xs",
				variant: "ghost",
				color: "neutral",
				icon: "i-lucide-key-round",
				"aria-label": "Keyboard shortcuts",
				class: "ml-auto",
				onClick: ($event) => shortcutsOpen.value = true
			}, null, _parent));
			_push(`</div><div class="flex flex-1 min-h-0"><section class="${(0, server_renderer_exports.ssrRenderClass)([(0, vue_exports.unref)(selectedId) && (0, vue_exports.unref)(prefs).splitView ? "lg:hidden xl:block" : "", "h-full w-full lg:w-[26rem] xl:w-[30rem] lg:border-r border-default overflow-hidden"])}" aria-label="Message list">`);
			_push((0, server_renderer_exports.ssrRenderComponent)(MessageList_default, {
				"selected-id": (0, vue_exports.unref)(selectedId),
				onSelect: openMessage,
				onStar: (id) => act(() => (0, vue_exports.unref)(msgs).toggleStar(id), null)
			}, null, _parent));
			_push(`</section>`);
			if ((0, vue_exports.unref)(selectedId) && (0, vue_exports.unref)(prefs).splitView) {
				_push(`<section class="${(0, server_renderer_exports.ssrRenderClass)([[(0, vue_exports.unref)(selectedId) ? "block" : "hidden", (0, vue_exports.unref)(prefs).splitView ? "lg:block" : "hidden"], "hidden flex-1 min-w-0 h-full"])}" aria-label="Message preview">`);
				_push((0, server_renderer_exports.ssrRenderComponent)(MessageView_default, {
					id: (0, vue_exports.unref)(selectedId),
					onDeleted: ($event) => select(null),
					onArchived: ($event) => select(null)
				}, null, _parent));
				_push(`</section>`);
			} else {
				_push(`<div class="hidden lg:flex flex-1 items-center justify-center text-center p-8">`);
				_push((0, server_renderer_exports.ssrRenderComponent)(EmptyState_default, {
					icon: "i-lucide-mail-open",
					color: "neutral",
					title: "Select a message",
					description: "Pick a message to preview it here, or press j / k to move through the list."
				}, null, _parent));
				_push(`</div>`);
			}
			_push(`</div></div>`);
			_push((0, server_renderer_exports.ssrRenderComponent)(ShortcutsOverlay_default, null, null, _parent));
			_push(`<!--]-->`);
		};
	}
});
// app/pages/inbox.vue
var _sfc_setup = inbox_vue_vue_type_script_setup_true_lang_default.setup;
inbox_vue_vue_type_script_setup_true_lang_default.setup = (props, ctx) => {
	const ssrContext = (0, vue_exports.useSSRContext)();
	(ssrContext.modules || (ssrContext.modules = /* @__PURE__ */ new Set())).add("pages/inbox.vue");
	return _sfc_setup ? _sfc_setup(props, ctx) : void 0;
};
var inbox_default = inbox_vue_vue_type_script_setup_true_lang_default;

export { inbox_default as default };
//# sourceMappingURL=inbox-DBfzN5j1.mjs.map
