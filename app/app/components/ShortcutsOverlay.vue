<script setup lang="ts">
import { SHORTCUT_DEFS } from '#shared/utils/shortcuts'
const open = useState<boolean>('shortcuts-open', () => false)
</script>

<template>
  <UModal v-model:open="open" title="Keyboard shortcuts">
    <template #body>
      <p class="text-sm text-muted mb-3">
        Shortcuts work on the inbox when no input is focused. Disable them in
        <NuxtLink to="/settings" class="text-primary underline">Settings → Shortcuts</NuxtLink>.
      </p>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2">
        <div v-for="s in SHORTCUT_DEFS" :key="s.id" class="flex items-center justify-between gap-3 text-sm">
          <span class="text-muted">{{ s.label }}</span>
          <kbd
            v-for="k in s.keys.split(' ')"
            :key="k"
            class="px-1.5 py-0.5 rounded border border-default bg-elevated font-mono text-xs"
          >{{ k }}</kbd>
        </div>
      </div>
    </template>
  </UModal>
</template>
