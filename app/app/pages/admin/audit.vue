<script setup lang="ts">
import type { AuditEntry } from '#shared/types'
import { formatFullDate } from '#shared/utils/format'

const entries = ref<AuditEntry[]>([])
const loading = ref(true)
const error = ref('')

async function load() {
  loading.value = true
  error.value = ''
  try {
    entries.value = asItems<AuditEntry>(await apiFetch('/api/v1/admin/audit-log'))
  } catch (e) {
    error.value = errMessage(e)
  } finally {
    loading.value = false
  }
}
onMounted(load)
</script>

<template>
  <div class="max-w-4xl mx-auto p-4 pb-16">
    <h1 class="text-xl font-semibold mb-4">Audit log</h1>
    <p class="text-sm text-muted mb-4">Admin-level actions: user / group / rule / webhook / settings changes — who, when, what.</p>

    <UAlert v-if="error" color="error" variant="subtle" icon="i-lucide-triangle-alert" title="Could not load audit log" :description="error" class="mb-3" />
    <div v-if="loading" class="space-y-2"><USkeleton v-for="i in 6" :key="i" class="h-10 w-full rounded" /></div>
    <EmptyState v-else-if="!entries.length" icon="i-lucide-scroll-text" color="neutral" title="Nothing logged" />

    <div v-else class="divide-y divide-default border border-default rounded-lg overflow-hidden">
      <div v-for="a in entries" :key="a.id" class="flex flex-wrap gap-x-3 gap-y-1 px-3 py-2 text-sm bg-default">
        <span class="text-dimmed shrink-0 w-40">{{ formatFullDate(a.at) }}</span>
        <span class="font-mono text-xs shrink-0">{{ a.action }}</span>
        <span class="flex-1 min-w-0 truncate">{{ a.target }}</span>
        <span class="text-muted text-xs shrink-0">{{ a.actorEmail }}</span>
      </div>
    </div>
  </div>
</template>
