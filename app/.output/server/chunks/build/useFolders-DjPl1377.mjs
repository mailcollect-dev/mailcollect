import { ag as useState, v as vue_exports, h as errMessage, g as apiFetch } from '../virtual/entry.mjs';

// app/composables/useFolders.ts
function useFolders() {
	const folders = useState("folders", () => []);
	const counts = useState("folder-counts", () => ({}));
	async function refresh() {
		folders.value = await apiFetch("/api/v1/folders");
		counts.value = (await apiFetch("/api/v1/folders/counts")).counts;
	}
	async function create(name) {
		await apiFetch("/api/v1/folders", {
			method: "POST",
			body: { name }
		});
		await refresh();
	}
	async function rename(id, name) {
		await apiFetch(`/api/v1/folders/${id}`, {
			method: "PATCH",
			body: { name }
		});
		await refresh();
	}
	async function remove(id) {
		await apiFetch(`/api/v1/folders/${id}`, { method: "DELETE" });
		await refresh();
	}
	const systemFolders = (0, vue_exports.computed)(() => folders.value.filter((f) => f.system));
	const userFolders = (0, vue_exports.computed)(() => folders.value.filter((f) => !f.system));
	const archiveId = (0, vue_exports.computed)(() => folders.value.find((f) => f.system && f.name === "Archive")?.id ?? "");
	function errorText(e) {
		return errMessage(e);
	}
	return {
		folders,
		counts,
		refresh,
		create,
		rename,
		remove,
		systemFolders,
		userFolders,
		archiveId,
		errorText
	};
}

export { useFolders as u };
//# sourceMappingURL=useFolders-DjPl1377.mjs.map
