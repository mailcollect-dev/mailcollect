import { u as useMessages } from './useMessages-Cz5lclc2.mjs';
import { v as vue_exports, af as usePrefs, f as useToast, s as server_renderer_exports, e as _sfc_main$8, a as ssrRenderList, d as _sfc_main$13, g as apiFetch, h as errMessage } from '../virtual/entry.mjs';
import { _ as _sfc_main } from './Skeleton-Boe6eoni.mjs';
import { _ as _sfc_main$1 } from './Alert-BWMmgL1s.mjs';
import { E as EmptyState_default } from './EmptyState--b54MQF3.mjs';
import { T as formatFullDate, a1 as formatSize } from '../_/nitro.mjs';

// app/components/MessageHtmlPane.vue?vue&type=script&setup=true&lang.ts
var MessageHtmlPane_vue_vue_type_script_setup_true_lang_default = /*@__PURE__*/ (0, vue_exports.defineComponent)({
	__name: "MessageHtmlPane",
	__ssrInlineRender: true,
	props: {
		html: {},
		allowImages: { type: Boolean }
	},
	setup(__props) {
		const props = __props;
		const BLOCKED_PLACEHOLDER = "data:image/svg+xml;charset=utf-8," + encodeURIComponent("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"240\" height=\"40\"><rect width=\"240\" height=\"40\" rx=\"6\" fill=\"#eef2f7\" stroke=\"#cbd5e1\"/><text x=\"12\" y=\"25\" font-family=\"sans-serif\" font-size=\"12\" fill=\"#64748b\">remote image blocked</text></svg>");
		function rewriteBlockedImages(html) {
			return html.replace(/<img\b[^>]*>/gi, (tag) => {
				const m = /\bsrc\s*=\s*("([^"]*)"|'([^']*)')/i.exec(tag);
				const src = m ? m[2] ?? m[3] ?? "" : "";
				if (!/^https?:/i.test(src)) return tag;
				return tag.replace(m[0], `src="${BLOCKED_PLACEHOLDER}" title="Remote image blocked — use Load images"`);
			});
		}
		const srcdoc = (0, vue_exports.computed)(() => [
			"<!doctype html><html><head><meta charset=\"utf-8\">",
			"<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; img-src ",
			props.allowImages ? "data: https: http:" : "data:",
			"; font-src 'none'; form-action 'none'\">",
			"<style>body{margin:0;padding:14px;font-family:ui-sans-serif,system-ui,sans-serif;font-size:14px;color:#1f2937;background:#fff;line-height:1.5}",
			"img{max-width:100%;height:auto}a{color:#0284c7}</style>",
			"</head><body>",
			props.allowImages ? props.html : rewriteBlockedImages(props.html),
			"</body></html>"
		].join(""));
		return (_ctx, _push, _parent, _attrs) => {
			_push(`<iframe${(0, server_renderer_exports.ssrRenderAttrs)((0, vue_exports.mergeProps)({
				srcdoc: (0, vue_exports.unref)(srcdoc),
				sandbox: "",
				class: "w-full h-[60vh] rounded-lg border border-default bg-white",
				title: "Rendered HTML email (sandboxed)"
			}, _attrs))}></iframe>`);
		};
	}
});
// app/components/MessageHtmlPane.vue
var _sfc_setup$1 = MessageHtmlPane_vue_vue_type_script_setup_true_lang_default.setup;
MessageHtmlPane_vue_vue_type_script_setup_true_lang_default.setup = (props, ctx) => {
	const ssrContext = (0, vue_exports.useSSRContext)();
	(ssrContext.modules || (ssrContext.modules = /* @__PURE__ */ new Set())).add("components/MessageHtmlPane.vue");
	return _sfc_setup$1 ? _sfc_setup$1(props, ctx) : void 0;
};
var MessageHtmlPane_default = Object.assign(MessageHtmlPane_vue_vue_type_script_setup_true_lang_default, { __name: "MessageHtmlPane" });
// app/components/MessageView.vue?vue&type=script&setup=true&lang.ts
var MessageView_vue_vue_type_script_setup_true_lang_default = /*@__PURE__*/ (0, vue_exports.defineComponent)({
	__name: "MessageView",
	__ssrInlineRender: true,
	props: { id: {} },
	emits: ["deleted", "archived"],
	setup(__props, { emit: __emit }) {
		const props = __props;
		const emit = __emit;
		const msgs = useMessages();
		const { prefs} = usePrefs();
		const toast = useToast();
		const detail = (0, vue_exports.ref)(null);
		const loading = (0, vue_exports.ref)(false);
		const loadError = (0, vue_exports.ref)("");
		const raw = (0, vue_exports.ref)("");
		const activeTab = (0, vue_exports.ref)(prefs.value.lastMessageTab);
		const allowImages = (0, vue_exports.ref)(false);
		async function loadMessage(id) {
			loading.value = true;
			loadError.value = "";
			raw.value = "";
			allowImages.value = false;
			try {
				const d = await apiFetch(`/api/v1/messages/${id}`);
				detail.value = d;
				if (!d.read) {
					await apiFetch(`/api/v1/messages/${id}/state`, {
						method: "PATCH",
						body: { read: true }
					}).catch(() => {});
					msgs.localUpdate(id, { read: true });
				}
			} catch (e) {
				detail.value = null;
				loadError.value = errMessage(e);
			} finally {
				loading.value = false;
			}
		}
		(0, vue_exports.watch)(() => props.id, (id) => void loadMessage(id), { immediate: true });
		const tabDefs = [
			{
				id: "html",
				label: "HTML",
				icon: "i-lucide-globe"
			},
			{
				id: "text",
				label: "Text",
				icon: "i-lucide-file-text"
			},
			{
				id: "raw",
				label: "Raw MIME",
				icon: "i-lucide-scroll"
			}
		];
		async function copyText(text, what) {
			try {
				await (void 0).clipboard.writeText(text);
				toast.add({
					title: `${what} copied to clipboard`,
					color: "success"
				});
			} catch {
				toast.add({
					title: "Clipboard unavailable",
					color: "error"
				});
			}
		}
		async function toggleStar() {
			if (!detail.value) return;
			try {
				await msgs.toggleStar(detail.value.id);
				detail.value = {
					...detail.value,
					starred: !detail.value.starred
				};
			} catch (e) {
				toast.add({
					title: "Star failed",
					description: errMessage(e),
					color: "error"
				});
			}
		}
		async function doArchive() {
			if (!detail.value) return;
			try {
				await msgs.archive(detail.value.id);
				toast.add({
					title: "Archived",
					color: "success"
				});
				emit("archived");
			} catch (e) {
				toast.add({
					title: "Archive failed",
					description: errMessage(e),
					color: "error"
				});
			}
		}
		async function doDelete() {
			if (!detail.value) return;
			try {
				await msgs.remove(detail.value.id);
				toast.add({
					title: "Deleted",
					color: "success"
				});
				emit("deleted");
			} catch (e) {
				toast.add({
					title: "Delete failed",
					description: errMessage(e),
					color: "error"
				});
			}
		}
		async function markUnread() {
			if (!detail.value) return;
			await msgs.setRead(detail.value.id, false).catch(() => {});
			toast.add({
				title: "Marked unread",
				color: "info"
			});
		}
		return (_ctx, _push, _parent, _attrs) => {
			_push(`<div${(0, server_renderer_exports.ssrRenderAttrs)((0, vue_exports.mergeProps)({ class: "flex flex-col h-full" }, _attrs))}>`);
			if ((0, vue_exports.unref)(loading)) {
				_push(`<div class="p-4 space-y-3" aria-busy="true">`);
				_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main, { class: "h-6 w-2/3" }, null, _parent));
				_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main, { class: "h-4 w-1/2" }, null, _parent));
				_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main, { class: "h-64 w-full" }, null, _parent));
				_push(`</div>`);
			} else if ((0, vue_exports.unref)(loadError)) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$1, {
				color: "error",
				variant: "subtle",
				icon: "i-lucide-triangle-alert",
				title: "Message unavailable",
				description: (0, vue_exports.unref)(loadError),
				class: "m-4"
			}, null, _parent));
			else if ((0, vue_exports.unref)(detail)) {
				_push(`<!--[--><div class="px-4 pt-3 pb-2 border-b border-default"><div class="flex items-start gap-2"><div class="min-w-0 flex-1"><h1 class="text-base font-semibold truncate">${(0, server_renderer_exports.ssrInterpolate)((0, vue_exports.unref)(detail).subject || "(no subject)")}</h1><div class="text-sm text-muted mt-0.5 truncate"> From <span class="font-medium text-default">${(0, server_renderer_exports.ssrInterpolate)((0, vue_exports.unref)(detail).from)}</span></div><div class="text-xs text-dimmed mt-0.5"> To: ${(0, server_renderer_exports.ssrInterpolate)((0, vue_exports.unref)(detail).to.join(", ") || "—")} `);
				if ((0, vue_exports.unref)(detail).cc.length) _push(`<!--[--> · Cc: ${(0, server_renderer_exports.ssrInterpolate)((0, vue_exports.unref)(detail).cc.join(", "))}<!--]-->`);
				else _push(`<!---->`);
				_push(`</div><div class="text-xs text-dimmed mt-0.5 flex flex-wrap gap-x-3"><span>${(0, server_renderer_exports.ssrInterpolate)((0, vue_exports.unref)(formatFullDate)((0, vue_exports.unref)(detail).receivedAt))}</span><span>${(0, server_renderer_exports.ssrInterpolate)((0, vue_exports.unref)(formatSize)((0, vue_exports.unref)(detail).size))}</span>`);
				if ((0, vue_exports.unref)(detail).messageId) _push(`<span class="font-mono">${(0, server_renderer_exports.ssrInterpolate)((0, vue_exports.unref)(detail).messageId)}</span>`);
				else _push(`<!---->`);
				_push(`</div></div><div class="flex items-center gap-1 shrink-0">`);
				_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
					icon: "i-lucide-star",
					size: "sm",
					color: (0, vue_exports.unref)(detail).starred ? "warning" : "neutral",
					variant: (0, vue_exports.unref)(detail).starred ? "solid" : "ghost",
					"aria-label": "Star or unstar",
					title: `Star (s)`,
					onClick: toggleStar
				}, null, _parent));
				_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
					icon: "i-lucide-archive",
					size: "sm",
					color: "neutral",
					variant: "ghost",
					"aria-label": "Archive",
					title: "Archive (e)",
					onClick: doArchive
				}, null, _parent));
				_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
					icon: "i-lucide-mail",
					size: "sm",
					color: "neutral",
					variant: "ghost",
					"aria-label": "Mark unread",
					title: "Mark unread (u)",
					onClick: markUnread
				}, null, _parent));
				_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
					icon: "i-lucide-trash-2",
					size: "sm",
					color: "neutral",
					variant: "ghost",
					"aria-label": "Delete",
					title: "Delete (#)",
					onClick: doDelete
				}, null, _parent));
				_push(`</div></div><div class="flex items-center gap-1 mt-3"><!--[-->`);
				ssrRenderList(tabDefs, (t) => {
					_push(`<button class="${(0, server_renderer_exports.ssrRenderClass)([(0, vue_exports.unref)(activeTab) === t.id ? "bg-elevated font-medium text-default" : "text-muted hover:bg-elevated/50", "px-3 py-1.5 text-sm rounded-md flex items-center gap-1.5 transition-colors"])}">`);
					_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$13, {
						name: t.icon,
						class: "size-4"
					}, null, _parent));
					_push(` ${(0, server_renderer_exports.ssrInterpolate)(t.label)}</button>`);
				});
				_push(`<!--]--><span class="ml-auto text-xs text-dimmed hidden sm:inline">last-used tab remembered</span></div></div><div class="flex-1 overflow-y-auto p-4">`);
				if ((0, vue_exports.unref)(activeTab) === "html") {
					_push(`<div>`);
					if ((0, vue_exports.unref)(detail).htmlBody && !(0, vue_exports.unref)(allowImages)) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$1, {
						color: "warning",
						variant: "subtle",
						icon: "i-lucide-image-off",
						title: "External images blocked",
						description: "Tracking pixels and remote images are blocked by default.",
						class: "mb-3"
					}, {
						actions: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
							if (_push) _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
								size: "xs",
								variant: "outline",
								color: "warning",
								onClick: ($event) => allowImages.value = true
							}, {
								default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
									if (_push) _push(`Load images`);
									else return [(0, vue_exports.createTextVNode)("Load images")];
								}),
								_: 1
							}, _parent, _scopeId));
							else return [(0, vue_exports.createVNode)(_sfc_main$8, {
								size: "xs",
								variant: "outline",
								color: "warning",
								onClick: ($event) => allowImages.value = true
							}, {
								default: (0, vue_exports.withCtx)(() => [(0, vue_exports.createTextVNode)("Load images")]),
								_: 1
							}, 8, ["onClick"])];
						}),
						_: 1
					}, _parent));
					else _push(`<!---->`);
					if ((0, vue_exports.unref)(detail).htmlBody) _push((0, server_renderer_exports.ssrRenderComponent)(MessageHtmlPane_default, {
						html: (0, vue_exports.unref)(detail).htmlBody,
						"allow-images": (0, vue_exports.unref)(allowImages)
					}, null, _parent));
					else _push((0, server_renderer_exports.ssrRenderComponent)(EmptyState_default, {
						icon: "i-lucide-file-x",
						color: "neutral",
						title: "No HTML part",
						description: "This message has no text/html body part.",
						class: "py-10"
					}, null, _parent));
					_push(`</div>`);
				} else if ((0, vue_exports.unref)(activeTab) === "text") {
					_push(`<div>`);
					if ((0, vue_exports.unref)(detail).textBody) {
						_push(`<div class="flex justify-end mb-2">`);
						_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
							icon: "i-lucide-copy",
							size: "xs",
							color: "neutral",
							variant: "ghost",
							onClick: ($event) => copyText((0, vue_exports.unref)(detail).textBody ?? "", "Text")
						}, {
							default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
								if (_push) _push(`Copy`);
								else return [(0, vue_exports.createTextVNode)("Copy")];
							}),
							_: 1
						}, _parent));
						_push(`</div>`);
					} else _push(`<!---->`);
					if ((0, vue_exports.unref)(detail).textBody) _push(`<pre class="whitespace-pre-wrap break-words font-mono text-sm leading-6">${(0, server_renderer_exports.ssrInterpolate)((0, vue_exports.unref)(detail).textBody)}</pre>`);
					else _push((0, server_renderer_exports.ssrRenderComponent)(EmptyState_default, {
						icon: "i-lucide-file-x",
						color: "neutral",
						title: "No plain-text part",
						description: "This message has no text/plain body part.",
						class: "py-10"
					}, null, _parent));
					_push(`</div>`);
				} else {
					_push(`<div><div class="flex justify-end mb-2">`);
					_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
						icon: "i-lucide-copy",
						size: "xs",
						color: "neutral",
						variant: "ghost",
						disabled: !(0, vue_exports.unref)(raw),
						onClick: ($event) => copyText((0, vue_exports.unref)(raw), "Raw MIME")
					}, {
						default: (0, vue_exports.withCtx)((_, _push, _parent, _scopeId) => {
							if (_push) _push(`Copy`);
							else return [(0, vue_exports.createTextVNode)("Copy")];
						}),
						_: 1
					}, _parent));
					_push(`</div><pre class="whitespace-pre-wrap break-words font-mono text-xs leading-5 bg-elevated/40 rounded-lg p-3 border border-default">${(0, server_renderer_exports.ssrInterpolate)((0, vue_exports.unref)(raw) || "Loading raw source…")}</pre></div>`);
				}
				if ((0, vue_exports.unref)(detail).attachments.length) {
					_push(`<div class="mt-4 border-t border-default pt-3"><div class="text-xs font-semibold text-dimmed uppercase tracking-wide mb-2"> Attachments (${(0, server_renderer_exports.ssrInterpolate)((0, vue_exports.unref)(detail).attachments.length)}) </div><div class="grid grid-cols-1 sm:grid-cols-2 gap-2"><!--[-->`);
					ssrRenderList((0, vue_exports.unref)(detail).attachments, (a) => {
						_push(`<div class="flex items-center gap-3 p-2 rounded-lg border border-default bg-elevated/30">`);
						if (a.mimeType.startsWith("image/")) _push(`<img${(0, server_renderer_exports.ssrRenderAttr)("src", `/api/v1/messages/${(0, vue_exports.unref)(detail).id}/attachments/${a.id}`)}${(0, server_renderer_exports.ssrRenderAttr)("alt", a.filename)} class="size-10 rounded object-cover border border-default bg-white">`);
						else _push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$13, {
							name: "i-lucide-paperclip",
							class: "size-5 text-dimmed shrink-0 ml-1"
						}, null, _parent));
						_push(`<div class="min-w-0 flex-1"><div class="text-sm truncate">${(0, server_renderer_exports.ssrInterpolate)(a.filename)}</div><div class="text-xs text-dimmed">${(0, server_renderer_exports.ssrInterpolate)(a.mimeType)} · ${(0, server_renderer_exports.ssrInterpolate)((0, vue_exports.unref)(formatSize)(a.size))}</div></div>`);
						_push((0, server_renderer_exports.ssrRenderComponent)(_sfc_main$8, {
							to: `/api/v1/messages/${(0, vue_exports.unref)(detail).id}/attachments/${a.id}`,
							icon: "i-lucide-download",
							size: "xs",
							variant: "subtle",
							color: "neutral",
							label: `Download ${a.filename}`
						}, null, _parent));
						_push(`</div>`);
					});
					_push(`<!--]--></div></div>`);
				} else _push(`<!---->`);
				_push(`</div><!--]-->`);
			} else _push(`<!---->`);
			_push(`</div>`);
		};
	}
});
// app/components/MessageView.vue
var _sfc_setup = MessageView_vue_vue_type_script_setup_true_lang_default.setup;
MessageView_vue_vue_type_script_setup_true_lang_default.setup = (props, ctx) => {
	const ssrContext = (0, vue_exports.useSSRContext)();
	(ssrContext.modules || (ssrContext.modules = /* @__PURE__ */ new Set())).add("components/MessageView.vue");
	return _sfc_setup ? _sfc_setup(props, ctx) : void 0;
};
var MessageView_default = Object.assign(MessageView_vue_vue_type_script_setup_true_lang_default, { __name: "MessageView" });

export { MessageView_default as M };
//# sourceMappingURL=MessageView-BNTakTQc.mjs.map
