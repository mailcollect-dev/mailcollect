import type { Folder } from '@mailcollect/shared'
import type { FolderUnreadCounts } from '#shared/types'
import { apiFetch, errMessage } from './useApi'

export function useFolders() {
  const folders = useState<Folder[]>('folders', () => [])
  const counts = useState<Record<string, number>>('folder-counts', () => ({}))

  async function refresh() {
    folders.value = await apiFetch<Folder[]>('/api/v1/folders')
    counts.value = (await apiFetch<FolderUnreadCounts>('/api/v1/folders/counts')).counts
  }

  async function create(name: string) {
    await apiFetch<Folder>('/api/v1/folders', { method: 'POST', body: { name } })
    await refresh()
  }

  async function rename(id: string, name: string) {
    await apiFetch<Folder>(`/api/v1/folders/${id}`, { method: 'PATCH', body: { name } })
    await refresh()
  }

  async function remove(id: string) {
    await apiFetch(`/api/v1/folders/${id}`, { method: 'DELETE' })
    await refresh()
  }

  const systemFolders = computed(() => folders.value.filter(f => f.system))
  const userFolders = computed(() => folders.value.filter(f => !f.system))

  const archiveId = computed(
    () => folders.value.find(f => f.system && f.name === 'Archive')?.id ?? '')

  function errorText(e: unknown): string {
    return errMessage(e)
  }

  return { folders, counts, refresh, create, rename, remove, systemFolders, userFolders, archiveId, errorText }
}
