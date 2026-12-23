<script setup lang="ts">
import type { WsEvent } from '@mailcollect/shared'
import { notificationText, readBrowserNotifyChoice, shouldNotify } from '#shared/utils/notify'

const drawer = ref(false)
const router = useRouter()
const { folders, refresh } = useFolders()
const { load: loadSession } = useSession()
onMounted(async () => {
  if (!folders.value.length) {
    await loadSession().catch(() => {})
    await refresh().catch(() => {})
  }
})
// integ-fix2 L4: app-wide live subscription. The no-op handler keeps the WS /
// polling transport connected on every page so the topbar badge never shows
// "offline" merely because the current page has no live consumer.
// Mailpit parity (browser notifications, lite): the same handler shows a
// desktop notification on message_ingested when this browser opted in AND the
// browser permission is granted; clicking it focuses the app on the message.
const live = useLiveUpdates()
function onLiveEvent(ev: WsEvent) {
  const text = notificationText(ev)
  if (!text) return
  if (typeof window === 'undefined' || !('Notification' in window)) return
  if (!shouldNotify(readBrowserNotifyChoice(window.localStorage), Notification.permission)) return
  try {
    const n = new Notification(text.title, { body: text.body, tag: `mc-${text.id}` })
    n.onclick = () => {
      window.focus()
      void router.push(`/messages/${text.id}`)
      n.close()
    }
  } catch {
    /* permission revoked or notifications unsupported */
  }
}
onMounted(() => live.start(onLiveEvent))
onBeforeUnmount(() => live.stop(onLiveEvent))
</script>

<template>
  <div class="min-h-screen bg-default text-default">
    <AppTopbar @open-menu="drawer = true" />
    <div class="flex">
      <aside class="hidden lg:block w-60 xl:w-64 shrink-0 border-r border-default sticky top-14 h-[calc(100vh-3.5rem)] overflow-y-auto">
        <AppSidebar />
      </aside>
      <main class="flex-1 min-w-0">
        <slot />
      </main>
    </div>

    <USlideover v-model:open="drawer" title="Mailbox" side="left">
      <template #body>
        <AppSidebar :on-navigate="() => { drawer = false }" />
      </template>
    </USlideover>

    <AdminWarningModal />
  </div>
</template>
