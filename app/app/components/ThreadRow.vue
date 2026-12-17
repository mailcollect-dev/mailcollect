<script setup lang="ts">
import type { ThreadSummary } from '#shared/types'
import { formatDate, displayName, formatRelative } from '#shared/utils/format'

const props = defineProps<{
  thread: ThreadSummary
  selectedId: string | null
  expanded: boolean
}>()
const emit = defineEmits<{ (e: 'select', id: string): void; (e: 'toggle'): void }>()

const { checkedIds, toggleChecked } = useMessages()
const threadIds = computed(() => props.thread.messages.map(m => m.id))
const allChecked = computed(() =>
  threadIds.value.length > 0 && threadIds.value.every(id => checkedIds.value.includes(id)))
function toggleThreadChecked() {
  const target = !allChecked.value // unchecked -> check all members; else clear them
  for (const id of threadIds.value) {
    if (checkedIds.value.includes(id) !== target) toggleChecked(id)
  }
}

const latest = computed(() => props.thread.messages[props.thread.messages.length - 1])
const participants = computed(() => {
  const seen = new Set<string>()
  for (const m of props.thread.messages) seen.add(displayName(m.from))
  return [...seen].slice(0, 3).join(', ')
})
</script>

<template>
  <div class="border-b border-default/60">
    <button
      class="w-full text-left px-3 py-2.5 hover:bg-elevated/50 transition-colors flex items-center gap-2"
      :class="expanded ? 'bg-elevated/40' : ''"
      @click="emit('toggle')"
    >
      <span class="shrink-0" data-testid="thread-check" @click.stop @keydown.enter.stop>
        <UCheckbox
          :model-value="allChecked"
          :aria-label="`Select thread: ${thread.subject || '(no subject)'}`"
          @update:model-value="toggleThreadChecked()"
        />
      </span>
      <UIcon :name="expanded ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'" class="size-4 text-dimmed shrink-0" />
      <UIcon name="i-lucide-messages-square" class="size-4 text-dimmed shrink-0" />
      <span class="text-sm truncate flex-1" :class="thread.unreadCount ? 'font-semibold' : 'text-muted'">
        {{ thread.subject || '(no subject)' }}
      </span>
      <UBadge v-if="thread.unreadCount" color="neutral" variant="subtle" size="sm">{{ thread.unreadCount }} new</UBadge>
      <UBadge color="neutral" variant="ghost" size="sm">{{ thread.messages.length }}</UBadge>
      <span class="text-xs text-dimmed shrink-0">{{ formatDate(latest.receivedAt) }}</span>
    </button>
    <div v-if="expanded" class="pb-1">
      <div
        v-for="m in thread.messages"
        :key="m.id"
        role="button"
        tabindex="0"
        class="flex items-center gap-2 pl-11 pr-3 py-1.5 cursor-pointer text-sm hover:bg-elevated/50"
        :class="selectedId === m.id ? 'bg-primary/10' : ''"
        @click="emit('select', m.id)"
        @keydown.enter="emit('select', m.id)"
      >
        <span class="shrink-0" data-testid="thread-msg-check" @click.stop @keydown.enter.stop>
          <UCheckbox
            :model-value="checkedIds.includes(m.id)"
            :aria-label="`Select message: ${m.subject || '(no subject)'}`"
            @update:model-value="toggleChecked(m.id)"
          />
        </span>
        <span class="size-1.5 rounded-full shrink-0" :class="m.read ? 'bg-transparent' : 'bg-primary'" />
        <span class="w-28 truncate text-muted shrink-0">{{ displayName(m.from) }}</span>
        <span class="flex-1 truncate text-muted">{{ m.snippet }}</span>
        <span class="text-xs text-dimmed shrink-0">{{ formatRelative(m.receivedAt) }}</span>
      </div>
      <div class="pl-11 pr-3 pt-1 text-[11px] text-dimmed">{{ participants }}</div>
    </div>
  </div>
</template>
