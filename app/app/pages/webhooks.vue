<script setup lang="ts">
// Personal webhooks (post-v1 "Per-User Webhooks"): signed-in users configure
// their own outbound webhooks. They fire only for messages visible to the
// signed-in user, scoped to the active namespace. Admins manage instance-wide
// webhooks at /admin/webhooks.
import type { WebhookBoundTarget } from '@mailcollect/shared'
import type { Webhook, WebhookDelivery } from '#shared/types'

const { user, isAuthed } = useSession()
const toast = useToast()
const webhooks = ref<Webhook[]>([])
const loading = ref(true)
const error = ref('')

async function load() {
  loading.value = true
  error.value = ''
  try {
    webhooks.value = asItems<Webhook>(await apiFetch('/api/v1/webhooks'))
  } catch (e) {
    error.value = errMessage(e)
  } finally {
    loading.value = false
  }
}
onMounted(async () => { if (isAuthed.value) await load() })

function boundLabel(t?: WebhookBoundTarget): string {
  if (!t) return 'unbound'
  switch (t.kind) {
    case 'user': return t.userId === user.value?.id ? 'me' : `user → ${t.userId}`
    case 'group': return `group → ${t.groupId}`
    case 'rule': return `rule → ${t.ruleId}`
    default: return 'all my visible mail'
  }
}

const createOpen = ref(false)
const cForm = reactive({ url: '', secret: '', boundKind: 'anonymous' as 'anonymous' | 'user' })
const cError = ref('')
async function doCreate() {
  cError.value = ''
  if (!cForm.url.trim()) { cError.value = 'Target URL is required'; return }
  const boundTarget: WebhookBoundTarget = cForm.boundKind === 'user'
    ? { kind: 'user', userId: user.value?.id ?? '' }
    : { kind: 'anonymous' }
  try {
    await apiFetch('/api/v1/webhooks', {
      method: 'POST',
      body: { url: cForm.url.trim(), secret: cForm.secret || undefined, boundTarget, attempts: 5, enabled: true },
    })
    toast.add({ title: 'Webhook created', color: 'success' })
    createOpen.value = false
    cForm.url = ''; cForm.secret = ''
    await load()
  } catch (e) {
    cError.value = errMessage(e)
  }
}

async function toggleEnabled(w: Webhook) {
  try {
    await apiFetch(`/api/v1/webhooks/${w.id}`, { method: 'PATCH', body: { enabled: !w.enabled } })
    await load()
  } catch (e) {
    toast.add({ title: 'Update failed', description: errMessage(e), color: 'error' })
  }
}

const delTarget = ref<Webhook | null>(null)
const delOpen = ref(false)
async function doDelete() {
  if (!delTarget.value) return
  try {
    await apiFetch(`/api/v1/webhooks/${delTarget.value.id}`, { method: 'DELETE' })
    toast.add({ title: 'Webhook deleted', color: 'success' })
    delOpen.value = false
    await load()
  } catch (e) {
    toast.add({ title: 'Delete failed', description: errMessage(e), color: 'error' })
  }
}

const drawerOpen = ref(false)
const drawerW = ref<Webhook | null>(null)
const deliveries = ref<WebhookDelivery[]>([])
const deliveriesLoading = ref(false)
async function openDrawer(w: Webhook) {
  drawerW.value = w
  drawerOpen.value = true
  deliveriesLoading.value = true
  try {
    deliveries.value = asItems<WebhookDelivery>(await apiFetch(`/api/v1/webhooks/${w.id}/deliveries`))
  } catch (e) {
    toast.add({ title: 'Could not load deliveries', description: errMessage(e), color: 'error' })
    deliveries.value = []
  } finally {
    deliveriesLoading.value = false
  }
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleString()
}
</script>

<template>
  <div class="mx-auto max-w-5xl p-4 md:p-6 space-y-4">
    <div class="flex items-center justify-between gap-2">
      <div>
        <h1 class="text-xl font-semibold">My webhooks</h1>
        <p class="text-sm text-muted">
          Personal outbound webhooks for mail you can see. Same payload and HMAC signing as admin webhooks.
        </p>
      </div>
      <UButton icon="i-lucide-plus" label="New webhook" :disabled="!isAuthed" @click="createOpen = true; cError = ''" />
    </div>

    <UCard v-if="!isAuthed" class="text-sm text-muted">Sign in to configure personal webhooks.</UCard>
    <template v-else>
      <p v-if="error" class="text-sm text-error">{{ error }}</p>
      <div v-if="loading" class="text-sm text-muted">Loading…</div>
      <UCard v-else-if="webhooks.length === 0" class="text-center text-sm text-muted py-8">
        No personal webhooks yet.
      </UCard>
      <UCard v-for="w in webhooks" :key="w.id">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="min-w-0">
            <div class="font-mono text-sm break-all">{{ w.url }}</div>
            <div class="text-xs text-muted mt-1">
              {{ boundLabel(w.binding) }} · {{ w.hasSecret ? 'signed' : 'unsigned' }} · max {{ w.maxAttempts }} attempts
            </div>
          </div>
          <div class="flex items-center gap-1">
            <UButton size="xs" variant="outline" color="neutral" label="Deliveries" @click="openDrawer(w)" />
            <USwitch :model-value="w.enabled" @update:model-value="() => toggleEnabled(w)" />
            <UButton size="xs" variant="ghost" color="error" icon="i-lucide-trash-2" aria-label="Delete webhook" @click="delTarget = w; delOpen = true" />
          </div>
        </div>
      </UCard>
    </template>

    <UModal v-model:open="createOpen" title="New personal webhook">
      <template #body>
        <div class="space-y-3">
          <UFormField label="Target URL (http/https)">
            <UInput v-model="cForm.url" placeholder="https://example.test/hook" class="w-full" />
          </UFormField>
          <UFormField label="Signing secret (optional)">
            <UInput v-model="cForm.secret" type="password" class="w-full" />
          </UFormField>
          <UFormField label="Trigger">
            <USelect
              v-model="cForm.boundKind"
              :items="[{ value: 'anonymous', label: 'Any mail I can see' }, { value: 'user', label: 'Mail bound to me (user target)' }]"
              value-key="value" class="w-full"
            />
          </UFormField>
          <p v-if="cError" class="text-sm text-error">{{ cError }}</p>
        </div>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2">
          <UButton color="neutral" variant="ghost" label="Cancel" @click="createOpen = false" />
          <UButton label="Create" @click="doCreate" />
        </div>
      </template>
    </UModal>

    <UModal v-model:open="delOpen" :title="`Delete ${delTarget?.url ?? ''}`">
      <template #body><p class="text-sm">Delete this webhook? Pending deliveries are dropped.</p></template>
      <template #footer>
        <div class="flex justify-end gap-2">
          <UButton color="neutral" variant="ghost" label="Cancel" @click="delOpen = false" />
          <UButton color="error" label="Delete webhook" @click="doDelete" />
        </div>
      </template>
    </UModal>

    <USlideover v-model:open="drawerOpen" :title="`Deliveries — ${drawerW?.url ?? ''}`">
      <template #body>
        <div v-if="deliveriesLoading" class="text-sm text-muted">Loading…</div>
        <div v-else-if="deliveries.length === 0" class="text-sm text-muted">No deliveries yet.</div>
        <div v-for="d in deliveries" :key="d.id" class="border-b border-default py-2 text-xs">
          <div class="flex items-center gap-2">
            <UBadge :color="d.status === 'ok' ? 'success' : d.status === 'failed' ? 'error' : 'neutral'" size="xs" :label="d.status" />
            <span class="font-mono">{{ d.statusCode ?? '—' }}</span>
            <span class="text-muted">attempt {{ d.attempt }}</span>
            <span class="ml-auto text-muted">{{ formatDate(d.createdAt) }}</span>
          </div>
          <div v-if="d.messageId" class="text-muted mt-1">message {{ d.messageId }}</div>
          <div v-if="d.error" class="text-error mt-1 break-words">{{ d.error }}</div>
        </div>
      </template>
    </USlideover>
  </div>
</template>
