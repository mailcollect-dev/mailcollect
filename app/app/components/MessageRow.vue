<script setup lang="ts">
import type { MessageSummary } from '@mailcollect/shared'
import { formatSize, formatDate, displayName, initials } from '#shared/utils/format'

const props = defineProps<{
  message: MessageSummary
  selected: boolean
  folderNames?: Record<string, string>
}>()
const emit = defineEmits<{
  (e: 'select'): void
  (e: 'star'): void
}>()

// search query for <mark> highlighting (empty outside search views)
const { q, checkedIds, toggleChecked } = useMessages()
// multi-selection for batch actions (Move to folder toolbar)
const checked = computed(() => checkedIds.value.includes(props.message.id))

const time = computed(() => formatDate(props.message.receivedAt))
const labels = computed(() =>
  (props.folderNames ? props.message.folderIds.map(id => props.folderNames?.[id]).filter(Boolean) : []))
</script>

<template>
  <div
    role="button"
    tabindex="0"
    class="group w-full text-left px-3 py-2.5 border-b border-default/60 cursor-pointer transition-colors flex gap-2.5"
    :class="[
      selected ? 'bg-primary/10' : 'hover:bg-elevated/50',
      !message.read ? '' : 'opacity-80',
    ]"
    @click="emit('select')"
    @keydown.enter="emit('select')"
  >
    <!-- batch-selection checkbox: must NOT open the row (click/keys stopped) -->
    <span
      class="shrink-0 self-center"
      data-testid="msg-check"
      @click.stop
      @keydown.enter.stop
      @keydown.space.stop
    >
      <UCheckbox
        :model-value="checked"
        :aria-label="`Select message: ${message.subject || '(no subject)'}`"
        @update:model-value="toggleChecked(message.id)"
      />
    </span>
    <div class="flex flex-col items-center gap-1 pt-0.5 w-8 shrink-0">
      <UAvatar :name="initials(message.from)" size="sm" :class="message.read ? 'grayscale' : ''" />
      <span
        v-if="!message.read"
        class="size-1.5 rounded-full bg-primary -mt-1"
        aria-label="unread"
      />
    </div>

    <div class="min-w-0 flex-1">
      <div class="flex items-baseline gap-2">
        <span class="text-sm truncate flex-1" :class="message.read ? 'text-muted' : 'font-semibold text-default'">
          <HighlightText :text="displayName(message.from)" :query="q" />
        </span>
        <span class="text-xs text-dimmed shrink-0">{{ time }}</span>
      </div>
      <div class="text-sm truncate" :class="message.read ? 'text-muted' : 'text-default'">
        <HighlightText :text="message.subject || '(no subject)'" :query="q" />
        <UIcon v-if="message.hasAttachments" name="i-lucide-paperclip" class="size-3.5 inline text-dimmed" aria-label="has attachments" />
      </div>
      <div class="text-xs text-dimmed truncate flex items-center gap-2">
        <span class="truncate"><HighlightText :text="message.snippet" :query="q" /></span>
        <span class="shrink-0">{{ formatSize(message.size) }}</span>
      </div>
      <div v-if="labels.length" class="flex gap-1 mt-1 flex-wrap">
        <UBadge v-for="l in labels" :key="l" size="sm" variant="subtle" color="neutral">{{ l }}</UBadge>
      </div>
    </div>

    <UButton
      :icon="message.starred ? 'i-lucide-star' : 'i-lucide-star'"
      size="xs"
      class="shrink-0 self-start min-h-7 min-w-7"
      :color="message.starred ? 'warning' : 'neutral'"
      :variant="message.starred ? 'solid' : 'ghost'"
      :aria-label="message.starred ? 'Unstar' : 'Star'"
      @click.stop="emit('star')"
    />
  </div>
</template>
