// Namespace switcher state (post-v1 "Multiple Inboxes / Namespaces").
// The active slug lives in the 'mc-namespace' useState (persisted by the
// namespace plugin) and is attached as X-MailCollect-Namespace by apiFetch.
import type { NamespaceListResponse, NamespaceView } from '@mailcollect/shared'

export function useNamespaces() {
  const active = useState<string>('mc-namespace', () => 'default')
  const items = useState<NamespaceView[]>('mc-namespaces', () => [])

  async function load() {
    try {
      const res = await apiFetch<NamespaceListResponse>('/api/v1/namespaces')
      const list = Array.isArray(res?.items) ? res.items : []
      items.value = list
      if (!list.some(n => n.slug === active.value)) active.value = 'default'
    } catch {
      // anonymous/offline: keep the current selection; the topbar hides the picker
    }
  }

  function setActive(slug: string) {
    active.value = slug || 'default'
  }

  return { active, items, load, setActive }
}
