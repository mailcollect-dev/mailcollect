<script setup lang="ts">
// Local empty-state block — Nuxt UI v3 has no UEmptyState component, so the
// app owns this one (icon + title + description + optional #actions slot).
withDefaults(defineProps<{
  icon?: string
  title?: string
  description?: string
}>(), { icon: 'i-lucide-inbox' })
</script>

<template>
  <div class="flex flex-col items-center justify-center text-center gap-2 px-6 py-10">
    <UIcon :name="icon" class="size-10 text-dimmed" />
    <div v-if="title" class="text-sm font-semibold text-default">{{ title }}</div>
    <div v-if="description" class="text-xs text-muted max-w-sm">{{ description }}</div>
    <div v-if="$slots.actions" class="mt-2 flex items-center gap-2">
      <slot name="actions" />
    </div>
  </div>
</template>
