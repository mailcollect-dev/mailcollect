<script setup lang="ts">
import type { VisibilityRule, MessageSummary } from '@mailcollect/shared'
import type { AdminGroup, MockUserRef, Webhook, WebhookDelivery } from '#shared/types'
import type { WebhookBoundTarget } from '@mailcollect/shared'

const toast = useToast()
const webhooks = ref<Webhook[]>([])
const rules = ref<VisibilityRule[]>([])
const users = ref<MockUserRef[]>([])
const groups = ref<AdminGroup[]>([])
const loading = ref(true)
const error = ref('')

async function load() {
  loading.value = true
  error.value = ''
  try {
    const [w, r, u, g] = await Promise.all([
      apiFetch('/api/v1/admin/webhooks'),
      apiFetch('/api/v1/admin/rules'),
      apiFetch('/api/v1/admin/users'),
      apiFetch('/api/v1/admin/groups'),
    ])
    webhooks.value = asItems<Webhook>(w)
    rules.value = asItems<VisibilityRule>(r)
    users.value = asItems<MockUserRef>(u)
    groups.value = asItems<AdminGroup>(g)
  } catch (e) {
    error.value = errMessage(e)
  } finally {
    loading.value = false
  }
}
onMounted(load)

// bound target = shared WebhookBoundTarget union object (never "kind:id")
const kindItems = [
  { value: 'rule', label: 'Visibility rule' },
  { value: 'anonymous', label: 'Anonymous context' },
  { value: 'user', label: 'Named user' },
  { value: 'group', label: 'User group' },
]
const targetItems = computed(() => {
  switch (cForm.boundKind) {
    case 'rule': return rules.value.map(r => ({ value: r.id, label: `${r.id} (${r.kind})` }))
    case 'user': return users.value.map(u => ({ value: u.id, label: u.email }))
    case 'group': return groups.value.map(g => ({ value: g.id, label: g.name }))
    default: return []
  }
})
function buildTarget(): Record<string, string> {
  switch (cForm.boundKind) {
    case 'rule': return { kind: 'rule', ruleId: cForm.boundId }
    case 'user': return { kind: 'user', userId: cForm.boundId }
    case 'group': return { kind: 'group', groupId: cForm.boundId }
    default: return { kind: 'anonymous' }
  }
}
// integ-fix2 H3: record field is `binding` (shared WebhookView — identical in
// mock and real backend). Guarded so an unexpected undefined can never throw
// inside v-for and blank the whole list (the old zero-rows symptom).
function boundLabel(t?: WebhookBoundTarget): string {
  if (!t) return 'unbound'
  switch (t.kind) {
    case 'rule': return `rule → ${t.ruleId}`
    case 'user': return `user → ${users.value.find(u => u.id === t.userId)?.email ?? t.userId}`
    case 'group': return `group → ${groups.value.find(g => g.id === t.groupId)?.name ?? t.groupId}`
    default: return 'anonymous context'
  }
}

// delivery drawer
const drawerOpen = ref(false)
const drawerW = ref<Webhook | null>(null)
const deliveries = ref<WebhookDelivery[]>([])
const deliveriesLoading = ref(false)
async function openDrawer(w: Webhook) {
  drawerW.value = w
  drawerOpen.value = true
  deliveriesLoading.value = true
  try {
    deliveries.value = asItems<WebhookDelivery>(await apiFetch(`/api/v1/admin/webhooks/${w.id}/deliveries`))
  } catch (e) {
    toast.add({ title: 'Could not load deliveries', description: errMessage(e), color: 'error' })
    deliveries.value = []
  } finally {
    deliveriesLoading.value = false
  }
}

const msgCache = ref<Record<string, string>>({})
async function subjectOf(id: string | null): Promise<string> {
  if (!id) return '—'
  if (msgCache.value[id]) return msgCache.value[id]
  try {
    const m = await apiFetch<MessageSummary>(`/api/v1/messages/${id}`)
    msgCache.value[id] = m.subject || '(no subject)'
  } catch {
    msgCache.value[id] = id
  }
  return msgCache.value[id]
}

// create
const createOpen = ref(false)
// nits N4: default binding = 'anonymous', a complete WebhookBoundTarget on its
// own (rule/user/group kinds also need a target id). The FIRST Create click can
// therefore never be a schema 422 once the URL is filled in.
const cForm = reactive({ url: '', secret: '', boundKind: 'anonymous', boundId: '', attempts: 5, enabled: true })
const cError = ref('')
async function doCreate() {
  cError.value = ''
  if (!cForm.url.trim()) { cError.value = 'Target URL is required'; return }
  if (cForm.boundKind !== 'anonymous' && !cForm.boundId) { cError.value = 'Pick the bound target for the selected kind'; return }
  try {
    await apiFetch('/api/v1/admin/webhooks', {
      method: 'POST',
      body: {
        url: cForm.url,
        secret: cForm.secret || undefined,
        boundTarget: buildTarget(),
        attempts: cForm.attempts,
        enabled: cForm.enabled,
      },
    })
    toast.add({ title: 'Webhook created', color: 'success' })
    createOpen.value = false
    Object.assign(cForm, { url: '', secret: '', boundKind: 'anonymous', boundId: '', attempts: 5, enabled: true })
    await load()
  } catch (e) { cError.value = errMessage(e) }
}

async function toggleEnabled(w: Webhook) {
  try {
    await apiFetch(`/api/v1/admin/webhooks/${w.id}`, { method: 'PATCH', body: { enabled: !w.enabled } })
    await load()
  } catch (e) {
    toast.add({ title: 'Toggle failed', description: errMessage(e), color: 'error' })
  }
}

const delTarget = ref<Webhook | null>(null)
const delOpen = ref(false)
async function doDelete() {
  if (!delTarget.value) return
  try {
    await apiFetch(`/api/v1/admin/webhooks/${delTarget.value.id}`, { method: 'DELETE' })
    toast.add({ title: 'Webhook deleted', color: 'success' })
    delOpen.value = false
    await load()
  } catch (e) {
    toast.add({ title: 'Delete failed', description: errMessage(e), color: 'error' })
  }
}
</script>

<template>
  <div class="max-w-4xl mx-auto p-4 pb-16">
    <div class="flex items-center justify-between mb-4">
      <h1 class="text-xl font-semibold">Webhooks</h1>
      <UButton icon="i-lucide-plus" label="Add webhook" @click="createOpen = true" />
    </div>
    <p class="text-sm text-muted mb-4">
      Each webhook is bound to an explicit target (a visibility rule or a named user) and
      fires only for messages visible under that context. Delivery is at-least-once with
      retries.
    </p>

    <UAlert v-if="error" color="error" variant="subtle" icon="i-lucide-triangle-alert" title="Could not load webhooks" :description="error" class="mb-3" />
    <div v-if="loading" class="space-y-2"><USkeleton v-for="i in 3" :key="i" class="h-16 w-full rounded-lg" /></div>
    <EmptyState v-else-if="!webhooks.length" icon="i-lucide-webhook" color="neutral" title="No webhooks" description="Configure a webhook to get HTTP notifications on new matching mail." />

    <div v-else class="space-y-2">
      <UCard v-for="w in webhooks" :key="w.id">
        <div class="flex flex-wrap items-center gap-3">
          <div class="min-w-0 flex-1">
            <div class="text-sm font-medium truncate">{{ w.url }}</div>
            <div class="text-xs text-dimmed mt-0.5 font-mono">{{ boundLabel(w.binding ?? (w as { boundTarget?: WebhookBoundTarget }).boundTarget) }}</div>
          </div>
          <UBadge v-if="w.hasSecret" color="neutral" variant="subtle" size="sm">HMAC secret</UBadge>
          <UBadge color="neutral" variant="subtle" size="sm" :title="`max delivery attempts: ${w.maxAttempts ?? 5}`">×{{ w.maxAttempts ?? 5 }}</UBadge>
          <UBadge :color="w.enabled ? 'success' : 'neutral'" variant="subtle" size="sm">{{ w.enabled ? 'enabled' : 'paused' }}</UBadge>
          <div class="flex items-center gap-1 shrink-0">
            <UButton size="xs" variant="subtle" color="neutral" icon="i-lucide-list" label="Deliveries" @click="openDrawer(w)" />
            <USwitch size="sm" :model-value="w.enabled" aria-label="Toggle webhook" @update:model-value="() => toggleEnabled(w)" />
            <UButton size="xs" variant="ghost" color="error" icon="i-lucide-trash-2" aria-label="Delete webhook" @click="delTarget = w; delOpen = true" />
          </div>
        </div>
      </UCard>
    </div>

    <USlideover v-model:open="drawerOpen" :title="`Delivery log — ${drawerW?.url ?? ''}`">
      <template #body>
        <div v-if="deliveriesLoading" class="space-y-2">
          <USkeleton v-for="i in 5" :key="i" class="h-12 w-full rounded" />
        </div>
        <EmptyState v-else-if="!deliveries.length" icon="i-lucide-inbox" color="neutral" title="No deliveries yet" />
        <div v-else class="space-y-2">
          <div
            v-for="d in deliveries" :key="d.id"
            class="flex items-center gap-3 text-sm p-2 rounded border border-default/60"
          >
            <UBadge
              :color="d.status === 'ok' || d.status === 'delivered' ? 'success' : d.status === 'pending' || d.status === 'retrying' ? 'warning' : 'error'"
              variant="subtle" size="sm"
            >{{ d.status }}</UBadge>
            <span class="font-mono text-xs w-12">{{ d.statusCode ?? d.responseCode ?? '—' }}</span>
            <div class="flex-1 min-w-0">
              <div class="truncate font-mono text-xs">{{ d.messageId ?? '(instance event)' }} · attempt {{ d.attempt ?? 1 }}</div>
              <div class="text-xs text-dimmed">{{ d.createdAt ?? d.attemptedAt }}{{ d.error ? ' — ' + d.error : '' }}</div>
            </div>
          </div>
        </div>
      </template>
    </USlideover>

    <UModal v-model:open="createOpen" title="Add webhook">
      <template #body>
        <div class="space-y-3">
          <UAlert v-if="cError" color="error" variant="subtle" :title="cError" />
          <UFormField label="Target URL" required><UInput v-model="cForm.url" placeholder="https://hooks.example.dev/ingest" class="w-full" /></UFormField>
          <UFormField label="HMAC secret (optional)"><UInput v-model="cForm.secret" type="password" class="w-full" /></UFormField>
          <UFormField label="Bound target kind" required help="Anonymous works on its own; the other kinds also need a target picked below.">
            <USelect v-model="cForm.boundKind" id="wh-bound-kind" :items="kindItems" value-key="value" label-key="label" class="w-full" />
          </UFormField>
          <UFormField v-if="cForm.boundKind !== 'anonymous'" label="Bound target" required>
            <USelectMenu v-model="cForm.boundId" id="wh-bound-target" :items="targetItems" value-key="value" label-key="label" placeholder="choose…" class="w-full" />
          </UFormField>
          <UFormField label="Max delivery attempts (1–20)">
            <UInput v-model.number="cForm.attempts" type="number" min="1" max="20" class="w-32" />
          </UFormField>
          <div class="flex items-center gap-2"><USwitch v-model="cForm.enabled" /><span class="text-sm">Enabled</span></div>
        </div>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2 w-full">
          <UButton color="neutral" variant="ghost" label="Cancel" @click="createOpen = false" />
          <UButton label="Create" @click="doCreate" />
        </div>
      </template>
    </UModal>

    <UModal v-model:open="delOpen" title="Delete webhook">
      <template #body><p class="text-sm">Delete <span class="font-medium">{{ delTarget?.url }}</span> and its delivery log?</p></template>
      <template #footer>
        <div class="flex justify-end gap-2 w-full">
          <UButton color="neutral" variant="ghost" label="Cancel" @click="delOpen = false" />
          <UButton color="error" label="Delete" @click="doDelete" />
        </div>
      </template>
    </UModal>
  </div>
</template>
