<script setup lang="ts">
import type { AdminSettings } from '#shared/types'

const toast = useToast()
const settings = ref<AdminSettings | null>(null)
const loading = ref(true)
const error = ref('')
const saving = ref(false)

const retentionDays = ref<string>('')
const maxCount = ref<string>('')
const maxSizeMb = ref<string>('')

async function load() {
  loading.value = true
  error.value = ''
  try {
    settings.value = await apiFetch<AdminSettings>('/api/v1/admin/settings')
    retentionDays.value = settings.value.retentionDays === null ? '' : String(settings.value.retentionDays)
    maxCount.value = settings.value.maxMessageCount === null ? '' : String(settings.value.maxMessageCount)
    maxSizeMb.value = settings.value.maxStoreSizeMb === null ? '' : String(settings.value.maxStoreSizeMb)
  } catch (e) {
    error.value = errMessage(e)
  } finally {
    loading.value = false
  }
}
onMounted(load)

function num(v: string): number | null {
  const n = Number(v)
  return v.trim() === '' || Number.isNaN(n) ? null : Math.max(0, Math.floor(n))
}

async function saveRetention() {
  if (!settings.value) return
  saving.value = true
  try {
    settings.value = await apiFetch<AdminSettings>('/api/v1/admin/settings', {
      method: 'PATCH',
      body: {
        retentionDays: num(retentionDays.value),
        maxMessageCount: num(maxCount.value),
        maxStoreSizeMb: num(maxSizeMb.value),
      },
    })
    toast.add({ title: 'Retention settings saved', color: 'success' })
  } catch (e) {
    toast.add({ title: 'Save failed', description: errMessage(e), color: 'error' })
  } finally {
    saving.value = false
  }
}

async function patchSettings(body: Partial<AdminSettings>, label: string) {
  if (!settings.value) return
  try {
    settings.value = await apiFetch<AdminSettings>('/api/v1/admin/settings', { method: 'PATCH', body })
    toast.add({ title: label, color: 'success' })
  } catch (e) {
    toast.add({ title: 'Save failed', description: errMessage(e), color: 'error' })
    await load()
  }
}

async function simulate() {
  try {
    const msg = await apiFetch<{ subject: string }>('/api/v1/ingest/simulate', { method: 'POST' })
    toast.add({ title: 'Message injected', description: msg.subject, color: 'success' })
  } catch (e) {
    toast.add({ title: 'Simulate failed', description: errMessage(e), color: 'error' })
  }
}

const wipeOpen = ref(false)
async function wipe() {
  try {
    await apiFetch('/api/v1/admin/dev/fresh', { method: 'POST' })
    toast.add({ title: 'Instance reset — heading to setup wizard', color: 'info' })
    await navigateTo('/setup')
  } catch (e) {
    toast.add({ title: 'Reset failed', description: errMessage(e), color: 'error' })
  }
}
</script>

<template>
  <div class="max-w-3xl mx-auto p-4 pb-16 space-y-6">
    <h1 class="text-xl font-semibold">Instance settings</h1>
    <UAlert v-if="error" color="error" variant="subtle" icon="i-lucide-triangle-alert" title="Could not load settings" :description="error" />

    <template v-if="settings">
      <section>
        <h2 class="text-sm font-semibold text-muted uppercase tracking-wide mb-3">Retention</h2>
        <UCard>
          <p class="text-xs text-dimmed mb-3">Keep forever by default. Oldest messages are evicted first when caps trigger. (Mock: caps are stored, no purge job runs here.)</p>
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <UFormField label="TTL (days, empty = keep forever)">
              <UInput v-model="retentionDays" type="number" min="0" placeholder="∞" class="w-full" />
            </UFormField>
            <UFormField label="Max messages">
              <UInput v-model="maxCount" type="number" min="0" placeholder="∞" class="w-full" />
            </UFormField>
            <UFormField label="Max store size (MB)">
              <UInput v-model="maxSizeMb" type="number" min="0" placeholder="∞" class="w-full" />
            </UFormField>
          </div>
          <UButton class="mt-3" :loading="saving" label="Save retention" @click="saveRetention" />
        </UCard>
      </section>

      <section>
        <h2 class="text-sm font-semibold text-muted uppercase tracking-wide mb-3">Access</h2>
        <UCard class="space-y-4">
          <div class="flex items-center justify-between">
            <div>
              <div class="text-sm font-medium">Anonymous access</div>
              <div class="text-xs text-dimmed">Shared anonymous identity may browse visible mail</div>
            </div>
            <USwitch :model-value="settings.anonymousEnabled" @update:model-value="(v: boolean) => patchSettings({ anonymousEnabled: v }, `Anonymous access ${v ? 'enabled' : 'disabled'}`)" />
          </div>
          <div class="flex items-center justify-between">
            <div>
              <div class="text-sm font-medium">Seeded “allow all → anonymous” rule</div>
              <div class="text-xs text-dimmed">The bootstrap seed; disabling it restricts anonymous visibility globally</div>
            </div>
            <USwitch
              color="warning"
              :model-value="settings.seededAllowAllActive"
              @update:model-value="(v: boolean) => patchSettings({ seededAllowAllActive: v }, `Seeded allow-all rule ${v ? 're-enabled' : 'disabled'}`)"
            />
          </div>
        </UCard>
      </section>

      <section>
        <h2 class="text-sm font-semibold text-muted uppercase tracking-wide mb-3">Analysis</h2>
        <UCard>
          <div class="flex items-center justify-between">
            <div>
              <div class="text-sm font-medium">Link check</div>
              <div class="text-xs text-dimmed">Async link extraction on ingest (real backend; stored here)</div>
            </div>
            <USwitch :model-value="settings.linkCheckEnabled" @update:model-value="(v: boolean) => patchSettings({ linkCheckEnabled: v }, `Link check ${v ? 'on' : 'off'}`)" />
          </div>
        </UCard>
      </section>

      <section>
        <h2 class="text-sm font-semibold text-muted uppercase tracking-wide mb-3">Dev mock tools</h2>
        <UCard class="space-y-3">
          <p class="text-xs text-dimmed">This UI is currently backed by the built-in dev mock (app/server/api/v1). These buttons exercise the ingest and bootstrap paths end-to-end.</p>
          <div class="flex flex-wrap gap-2">
            <UButton icon="i-lucide-zap" variant="outline" color="neutral" label="Simulate incoming message" @click="simulate" />
            <UButton icon="i-lucide-rotate-ccw" variant="outline" color="error" label="Reset to fresh install" @click="wipeOpen = true" />
          </div>
        </UCard>
      </section>
    </template>
    <div v-else-if="loading" class="space-y-3"><USkeleton v-for="i in 3" :key="i" class="h-28 w-full rounded-lg" /></div>

    <UModal v-model:open="wipeOpen" title="Reset mock instance?">
      <template #body>
        <p class="text-sm">
          Wipes all users (including you), messages and state, leaving a fresh
          no-admin instance — the setup wizard will appear. <b>Dev mock only.</b>
        </p>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2 w-full">
          <UButton color="neutral" variant="ghost" label="Cancel" @click="wipeOpen = false" />
          <UButton color="error" label="Reset instance" @click="wipe" />
        </div>
      </template>
    </UModal>
  </div>
</template>
