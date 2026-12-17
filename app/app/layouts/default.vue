<script setup lang="ts">
import type { WsEvent } from '@mailcollect/shared'

const drawer = ref(false)
const { folders, refresh } = useFolders()
const { load: loadSession } = useSession()
onMounted(async () => {
  if (!folders.value.length) {
    await loadSession().catch(() => {})
    await refresh().catch(() => {})
  }
})
// integ-fix2 L4: app-wide live subscription (no-op handler). Keeps the WS /
// polling transport connected on every page so the topbar badge never shows
// "offline" merely because the current page has no live consumer.
const live = useLiveUpdates()
const keepAlive = (_ev: WsEvent) => {}
onMounted(() => live.start(keepAlive))
onBeforeUnmount(() => live.stop(keepAlive))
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
