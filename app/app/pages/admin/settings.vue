<script setup lang="ts">
// integ-fix2 H1: this page now speaks the REAL backend contract only.
// GET returns AdminSettingsView {anonymousVisibility, onboardingDone,
// retention{ttlSeconds,maxCount,maxSizeBytes}}; PATCH sends the strict
// AdminSettingsPatch — the old flat fields (retentionDays, anonymousEnabled,
// seededAllowAllActive, linkCheckEnabled...) are gone: the backend 422s them,
// so the page must never send them.
import type { AdminSettingsView, AdminSettingsPatch } from '@mailcollect/shared'

const toast = useToast()
const settings = ref<AdminSettingsView | null>(null)
const loading = ref(true)
const error = ref('')
const saving = ref(false)
// L2: mock-only affordances hide when the app server forwards to the backend.
const proxyMode = useState<boolean>('proxy-mode', () => false)

// inputs are days/MB for humans; the wire uses seconds/bytes.
// NOTE: UInput type="number" binds number|empty, not guaranteed string.
const retentionDays = ref<string | number>('')
const maxCount = ref<string | number>('')
const maxSizeMb = ref<string | number>('')

function fromWire() {
  const r = settings.value?.retention ?? null
  retentionDays.value = r?.ttlSeconds == null ? '' : String(Math.round(r.ttlSeconds / 86_400))
  maxCount.value = r?.maxCount == null ? '' : String(r.maxCount)
  maxSizeMb.value = r?.maxSizeBytes == null ? '' : String(Math.round(r.maxSizeBytes / 1_048_576))
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    settings.value = await apiFetch<AdminSettingsView>('/api/v1/admin/settings')
    fromWire()
  } catch (e) {
    error.value = errMessage(e)
  } finally {
    loading.value = false
  }
}
onMounted(load)

function num(v: string | number | null): number | null {
  if (v === null || v === '' || (typeof v === 'number' && Number.isNaN(v))) return null
  const n = Number(v)
  return Number.isNaN(n) ? null : Math.max(0, Math.floor(n))
}

async function saveRetention() {
  if (!settings.value) return
  saving.value = true
  try {
    const ttl = num(retentionDays.value)
    const mb = num(maxSizeMb.value)
    const body: AdminSettingsPatch = {
      retention: {
        ttlSeconds: ttl === null ? null : ttl * 86_400,
        maxCount: num(maxCount.value),
        maxSizeBytes: mb === null ? null : mb * 1_048_576,
      },
    }
    settings.value = await apiFetch<AdminSettingsView>('/api/v1/admin/settings', { method: 'PATCH', body })
    fromWire()
    toast.add({ title: 'Retention settings saved', color: 'success' })
  } catch (e) {
    toast.add({ title: 'Save failed', description: errMessage(e), color: 'error' })
  } finally {
    saving.value = false
  }
}

async function setAnonymousVisibility(allowAll: boolean) {
  if (!settings.value) return
  try {
    settings.value = await apiFetch<AdminSettingsView>('/api/v1/admin/settings', {
      method: 'PATCH',
      body: { anonymousVisibility: allowAll ? 'allow_all' : 'restricted' } satisfies AdminSettingsPatch,
    })
    toast.add({ title: allowAll ? 'Inbox opened to anonymous visitors' : 'Inbox restricted to signed-in users', color: 'success' })
  } catch (e) {
    toast.add({ title: 'Save failed', description: errMessage(e), color: 'error' })
    await load()
  }
}

async function setLinkCheck(on: boolean) {
  if (!settings.value) return
  try {
    settings.value = await apiFetch<AdminSettingsView>('/api/v1/admin/settings', {
      method: 'PATCH',
      body: { linkCheckEnabled: on } satisfies AdminSettingsPatch,
    })
    toast.add({ title: on ? 'Link checking enabled' : 'Link checking disabled', color: 'success' })
  } catch (e) {
    toast.add({ title: 'Save failed', description: errMessage(e), color: 'error' })
    await load()
  }
}

// M4: retention pass is backend-only (the mock has no purge job); reachable
// through the nitro catch-all, no mock handler involved.
const runningRetention = ref(false)
async function runRetentionNow() {
  runningRetention.value = true
  try {
    const res = await apiFetch<{ removed: number; freedBytes: number }>('/api/v1/admin/retention/run', { method: 'POST' })
    toast.add({
      title: `Retention pass complete — ${res.removed} message(s) removed`,
      description: `${(res.freedBytes / 1_048_576).toFixed(1)} MB freed`,
      color: 'success',
    })
  } catch (e) {
    toast.add({ title: 'Retention run failed', description: errMessage(e), color: 'error' })
  } finally {
    runningRetention.value = false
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
          <p class="text-xs text-dimmed mb-3">
            Keep forever by default. Oldest messages are evicted first when caps trigger.
            <template v-if="proxyMode">The backend runs a scheduled purge pass; you can also trigger one now.</template>
            <template v-else>(Mock: caps are stored, no purge job runs here.)</template>
          </p>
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
          <div class="flex items-center gap-3 mt-4">
            <UButton icon="i-lucide-save" :loading="saving" @click="saveRetention">Save retention</UButton>
            <UButton v-if="proxyMode" variant="soft" color="neutral" icon="i-lucide-recycle" :loading="runningRetention" @click="runRetentionNow">
              Run retention pass now
            </UButton>
          </div>
        </UCard>
      </section>

      <section>
        <h2 class="text-sm font-semibold text-muted uppercase tracking-wide mb-3">Anonymous visibility</h2>
        <UCard class="space-y-3">
          <div class="flex items-start justify-between gap-4">
            <div>
              <p class="text-sm font-medium">Open inbox to anonymous visitors</p>
              <p class="text-xs text-dimmed mt-1">
                When off, only messages explicitly allowed by rules appear for visitors and non-admin users.
              </p>
            </div>
            <USwitch
              :model-value="settings.anonymousVisibility === 'allow_all'"
              @update:model-value="setAnonymousVisibility($event as boolean)"
            />
          </div>
          <p v-if="settings.anonymousVisibility === 'allow_all'" class="text-xs text-dimmed">
            A catch-all “allow all → anonymous” visibility rule is active. Review it under
            <NuxtLink class="text-primary hover:underline" to="/admin/rules">Admin → rules</NuxtLink> once real users exist.
          </p>
        </UCard>
      </section>

      <section>
        <h2 class="text-sm font-semibold text-muted uppercase tracking-wide mb-3">Analysis</h2>
        <UCard>
          <div class="flex items-start justify-between gap-4">
            <div>
              <p class="text-sm font-medium">Link checking</p>
              <p class="text-xs text-dimmed mt-1">
                Fetches http(s) links in incoming mail (guarded against private/metadata addresses) and shows
                status codes and redirect chains in the message Analysis tab. New messages are only checked while this is on.
              </p>
            </div>
            <USwitch
              :model-value="settings.linkCheckEnabled"
              data-testid="link-check-toggle"
              @update:model-value="(v: boolean) => setLinkCheck(v)"
            />
          </div>
        </UCard>
      </section>

      <!-- L2: dev tools exist only in mock mode — in proxy mode they would be
           dead buttons (no /ingest/simulate, no dev-reset on the backend). -->
      <section v-if="!proxyMode">
        <h2 class="text-sm font-semibold text-muted uppercase tracking-wide mb-3">Developer tools</h2>
        <UCard>
          <p class="text-xs text-dimmed mb-3">
            Only available in the static mock demo: inject synthetic POP3 deliveries or wipe the demo instance back to the setup wizard.
          </p>
          <div class="flex items-center gap-3">
            <UButton variant="soft" color="neutral" icon="i-lucide-zap" @click="simulate">Simulate ingest</UButton>
            <UButton variant="soft" color="error" icon="i-lucide-trash-2" @click="wipeOpen = true">Reset demo instance</UButton>
          </div>
        </UCard>
      </section>
    </template>

    <UModal v-model:open="wipeOpen" title="Reset demo instance?">
      <template #body>
        <p class="text-sm">All mock data (users, messages, rules, settings) returns to its seeded state and the setup wizard starts over. Only affects this demo store.</p>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2 w-full">
          <UButton color="neutral" variant="soft" @click="wipeOpen = false">Cancel</UButton>
          <UButton color="error" @click="wipeOpen = false; wipe()">Reset</UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>
