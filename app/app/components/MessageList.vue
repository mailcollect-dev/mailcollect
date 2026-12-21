<script setup lang="ts">
const props = defineProps<{ selectedId: string | null }>()
const emit = defineEmits<{ (e: 'select', id: string): void; (e: 'star', id: string): void }>()

const { items, threads, loading, error, total, threading, load, folder, q, listAtTop, scrollTopRequest } = useMessages()
const { folders } = useFolders()
const { user } = useSession()

// live-insert placement: report when the reader is at the top of the list
const listEl = ref<HTMLElement | null>(null)
function onListScroll() {
  const el = listEl.value
  if (el) listAtTop.value = el.scrollTop <= 24
}
watch(scrollTopRequest, () => {
  if (listEl.value) listEl.value.scrollTop = 0
})

const folderNames = computed(() => {
  const map: Record<string, string> = {}
  for (const f of folders.value) map[f.id] = f.name
  return map
})

const expanded = useState<Set<string>>('threads-expanded', () => new Set())
function isExpanded(id: string) { return expanded.value.has(id) }
function toggle(id: string) {
  const next = new Set(expanded.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  expanded.value = next
}
</script>

<template>
  <div class="flex flex-col h-full">
    <div v-if="loading" class="p-3 space-y-3" aria-busy="true" aria-label="Loading messages">
      <USkeleton v-for="i in 6" :key="i" class="h-16 w-full rounded-lg" />
    </div>

    <div v-else-if="error" class="p-4">
      <UAlert
        color="error"
        variant="subtle"
        icon="i-lucide-triangle-alert"
        title="Could not load messages"
        :description="error"
      >
        <template #actions>
          <UButton size="xs" variant="outline" color="error" @click="load">Retry</UButton>
        </template>
      </UAlert>
    </div>

    <EmptyState
      v-else-if="!items.length && !threads.length"
      color="neutral"
      :title="q ? 'No results' : folder === 'starred' ? 'Nothing starred' : folder === 'archive' ? 'Archive is empty' : 'Inbox zero'"
      :description="q ? `Nothing matches “${q}”.` : user ? 'Messages captured by MailCollect appear here. Try the simulate button in the top bar.' : 'Messages captured by MailCollect appear here. Sign in to simulate an incoming message.'"
      icon="i-lucide-inbox"
      class="py-16"
    >
      <template #actions>
        <UButton size="sm" variant="soft" color="neutral" label="Refresh" icon="i-lucide-rotate-cw" @click="load" />
      </template>
    </EmptyState>

    <div v-else ref="listEl" class="overflow-y-auto" role="list" @scroll="onListScroll">
      <template v-if="threading">
        <ThreadRow
          v-for="t in threads"
          :key="t.id"
          :thread="t"
          :selected-id="selectedId"
          :expanded="isExpanded(t.id)"
          @toggle="toggle(t.id)"
          @select="id => emit('select', id)"
        />
      </template>
      <template v-else>
        <MessageRow
          v-for="m in items"
          :key="m.id"
          :message="m"
          :selected="m.id === selectedId"
          :folder-names="folderNames"
          @select="emit('select', m.id)"
          @star="emit('star', m.id)"
        />
      </template>
      <div class="p-3 text-xs text-dimmed text-center">{{ total }} message{{ total === 1 ? '' : 's' }}</div>
    </div>
  </div>
</template>
