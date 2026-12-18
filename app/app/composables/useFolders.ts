import type { Folder } from '@mailcollect/shared'
import type { FolderUnreadCounts } from '#shared/types'
import { apiFetch, asItems, errMessage } from './useApi'

// PERF: refresh lifecycle shared across every useFolders() instance.
// - /folders and /folders/counts are independent endpoints -> fetched in
//   parallel (was a two-call waterfall).
// - concurrent refresh() calls (10 s timer, live rule_changed events,
//   post-action refreshes, layout boot) collapse into ONE in-flight chain;
//   a refresh requested while one is running sets a trailing re-run flag, so
//   a mutation that lands mid-flight is still reflected exactly once after
//   the running fetch finishes (no stale read, no N-fold refetch storm).
let refreshInflight: Promise<void> | null = null
let refreshQueued = false

export function useFolders() {
  const folders = useState<Folder[]>('folders', () => [])
  const counts = useState<Record<string, number>>('folder-counts', () => ({}))

  async function refresh(): Promise<void> {
    if (refreshInflight) {
      refreshQueued = true
      return refreshInflight
    }
    const chain = (async () => {
      try {
        do {
          refreshQueued = false
          const [rawFolders, rawCounts] = await Promise.all([
            apiFetch('/api/v1/folders'),
            apiFetch<FolderUnreadCounts>('/api/v1/folders/counts'),
          ])
          // real backend: { items: [...] } envelope (parity item 1); tolerate bare arrays
          folders.value = asItems<Folder>(rawFolders)
          // { counts, totals } keyed by FOLDER ID (parity item 3); `counts` = unread
          counts.value = rawCounts?.counts ?? {}
        } while (refreshQueued)
      } finally {
        refreshInflight = null
      }
    })()
    refreshInflight = chain
    return chain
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

  const inboxId = computed(
    () => folders.value.find(f => f.system && f.name.toLowerCase() === 'inbox')?.id ?? '')

  /**
   * Destinations for 'Move to folder' (REPLACE semantics): Inbox + Archive +
   * user folders. The Star/Starred system row is never a destination — star
   * membership is driven by the starred flag, not folder ids — so it is
   * excluded here to keep the picker honest. Distinct from the additive
   * 'Add label' filters concept on the settings page.
   */
  const moveDestinations = computed(() =>
    folders.value
      .filter(f => !(f.system && ['star', 'starred'].includes(f.name.toLowerCase())))
      .map(f => ({ value: f.id, label: f.name })))

  function errorText(e: unknown): string {
    return errMessage(e)
  }

  return { folders, counts, refresh, create, rename, remove, systemFolders, userFolders, archiveId, inboxId, moveDestinations, errorText }
}
