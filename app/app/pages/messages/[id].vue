<script setup lang="ts">
const route = useRoute()
const id = computed(() => String(route.params.id ?? ''))
async function back() { await navigateTo('/inbox') }
</script>

<template>
  <div class="flex flex-col h-[calc(100vh-3.5rem)]">
    <div class="flex items-center gap-2 px-3 py-2 border-b border-default">
      <UButton icon="i-lucide-arrow-left" size="sm" color="neutral" variant="ghost" label="Back" @click="back" />
      <span class="text-xs text-dimmed font-mono">{{ id }}</span>
    </div>
    <MessageView :id="id" @deleted="back" @archived="back" class="flex-1 min-h-0" />
  </div>
</template>
