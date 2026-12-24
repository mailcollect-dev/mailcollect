<script setup lang="ts">
import { rawRuleBody, ruleFromRaw, ruleToRaw } from '#shared/utils/raw-rule'
import type { RuleTarget, VisibilityRule } from '@mailcollect/shared'
import type { AdminGroup, MockUserRef } from '#shared/types'
import {
  buildConditionGroup, describeGroup, draftFromConditionGroup, emptyGroup,
  type DraftGroup,
} from '#shared/utils/condition-builder'

const toast = useToast()
const rules = ref<VisibilityRule[]>([])
const users = ref<MockUserRef[]>([])
const groups = ref<AdminGroup[]>([])
const unmatched = ref<{ count: number; shown: boolean } | null>(null)
const loading = ref(true)
const error = ref('')

async function load() {
  loading.value = true
  error.value = ''
  try {
    const [r, u, g, um] = await Promise.all([
      apiFetch('/api/v1/admin/rules'),
      apiFetch('/api/v1/admin/users'),
      apiFetch('/api/v1/admin/groups'),
      apiFetch<{ count: number; shown: boolean }>('/api/v1/admin/rules/unmatched').catch(() => null),
    ])
    rules.value = asItems<VisibilityRule>(r)
    users.value = asItems<MockUserRef>(u)
    groups.value = asItems<AdminGroup>(g)
    unmatched.value = um
  } catch (e) {
    error.value = errMessage(e)
  } finally {
    loading.value = false
  }
}
onMounted(load)

function targetLabel(t: RuleTarget): string {
  if (t.kind === 'anonymous') return 'anonymous'
  if (t.kind === 'user') return `user: ${users.value.find(u => u.id === t.userId)?.email ?? t.userId}`
  return `group: ${groups.value.find(g => g.id === t.groupId)?.name ?? t.groupId}`
}

// editor state
const editOpen = ref(false)
const editId = ref<string | null>(null) // null = create
const eKind = ref<'allow' | 'deny'>('allow')
const eTargets = ref<Array<{ kind: 'anonymous' | 'user' | 'group'; targetId: string }>>([{ kind: 'anonymous', targetId: '' }])
const eGroup = ref<DraftGroup>(emptyGroup())
const eEnabled = ref(true)
const eError = ref('')
// Raw YAML/JSON editing (post-v1): edit the same rule document as YAML or JSON.
const eRawMode = ref(false)
const eRawText = ref('')

const targetKindItems = [
  { value: 'anonymous', label: 'Anonymous' },
  { value: 'user', label: 'User' },
  { value: 'group', label: 'Group' },
]
function targetValueItems(kind: 'anonymous' | 'user' | 'group') {
  if (kind === 'anonymous') return [{ value: 'anonymous', label: 'the shared anonymous identity' }]
  if (kind === 'user') return users.value.map(u => ({ value: u.id, label: u.email }))
  return groups.value.map(g => ({ value: g.id, label: g.name }))
}

function startCreate() {
  editId.value = null
  eKind.value = 'allow'
  eTargets.value = [{ kind: 'anonymous', targetId: '' }]
  eGroup.value = emptyGroup()
  eEnabled.value = true
  eError.value = ''
  eRawMode.value = false
  eRawText.value = ''
  editOpen.value = true
}

function startEdit(r: VisibilityRule) {
  editId.value = r.id
  eKind.value = r.kind
  eTargets.value = r.targets.map(t =>
    t.kind === 'anonymous' ? { kind: 'anonymous', targetId: 'anonymous' }
      : t.kind === 'user' ? { kind: 'user', targetId: t.userId }
        : { kind: 'group', targetId: t.groupId })
  eGroup.value = draftFromConditionGroup(r.match)
  eEnabled.value = r.enabled
  eError.value = ''
  eRawMode.value = false
  eRawText.value = ruleToRaw({ kind: r.kind, targets: r.targets, match: r.match, enabled: r.enabled })
  editOpen.value = true
}

function currentRuleBody() {
  const built = buildConditionGroup(eGroup.value)
  const targets: RuleTarget[] = []
  for (const t of eTargets.value) {
    if (t.kind === 'anonymous') targets.push({ kind: 'anonymous' })
    else if (t.kind === 'user') { if (t.targetId) targets.push({ kind: 'user', userId: t.targetId }) }
    else if (t.targetId) targets.push({ kind: 'group', groupId: t.targetId })
  }
  return { kind: eKind.value, targets, match: built.ok ? built.group : null, enabled: eEnabled.value }
}

function toggleRawMode() {
  if (!eRawMode.value) eRawText.value = ruleToRaw(currentRuleBody() as never)
  eRawMode.value = !eRawMode.value
  eError.value = ''
}

async function save() {
  eError.value = ''
  let body: { kind: 'allow' | 'deny'; targets: RuleTarget[]; match: Record<string, unknown>; enabled: boolean }
  if (eRawMode.value) {
    try {
      const raw = rawRuleBody(ruleFromRaw(eRawText.value))
      body = { kind: raw.kind, targets: raw.targets as unknown as RuleTarget[], match: raw.match, enabled: raw.enabled }
    } catch (e) {
      eError.value = (e as Error).message
      return
    }
  } else {
    const built = buildConditionGroup(eGroup.value)
    if (!built.ok) { eError.value = built.errors.join('; '); return }
    const targets: RuleTarget[] = []
    for (const t of eTargets.value) {
      if (t.kind === 'anonymous') targets.push({ kind: 'anonymous' })
      else if (t.kind === 'user') {
        if (!t.targetId) { eError.value = 'Pick a target user'; return }
        targets.push({ kind: 'user', userId: t.targetId })
      } else {
        if (!t.targetId) { eError.value = 'Pick a target group'; return }
        targets.push({ kind: 'group', groupId: t.targetId })
      }
    }
    body = { kind: eKind.value, targets, match: built.group as unknown as Record<string, unknown>, enabled: eEnabled.value }
  }
  try {
    if (editId.value) await apiFetch(`/api/v1/admin/rules/${editId.value}`, { method: 'PATCH', body })
    else await apiFetch('/api/v1/admin/rules', { method: 'POST', body })
    toast.add({ title: 'Rule saved — visibility is recomputed at query time', color: 'success' })
    editOpen.value = false
    await load()
  } catch (e) {
    eError.value = errMessage(e)
  }
}

const delTarget = ref<VisibilityRule | null>(null)
const delOpen = ref(false)
async function doDelete() {
  if (!delTarget.value) return
  try {
    await apiFetch(`/api/v1/admin/rules/${delTarget.value.id}`, { method: 'DELETE' })
    toast.add({ title: 'Rule deleted', color: 'success' })
    delOpen.value = false
    await load()
  } catch (e) {
    toast.add({ title: 'Delete failed', description: errMessage(e), color: 'error' })
  }
}

async function toggleEnabled(r: VisibilityRule) {
  try {
    await apiFetch(`/api/v1/admin/rules/${r.id}`, { method: 'PATCH', body: { enabled: !r.enabled } })
    await load()
  } catch (e) {
    toast.add({ title: 'Toggle failed', description: errMessage(e), color: 'error' })
  }
}
</script>

<template>
  <div class="max-w-4xl mx-auto p-4 pb-16">
    <div class="flex items-center justify-between mb-4">
      <h1 class="text-xl font-semibold">Visibility rules</h1>
      <UButton icon="i-lucide-plus" label="New rule" @click="startCreate" />
    </div>

    <UAlert
      color="info"
      variant="subtle"
      icon="i-lucide-scale"
      title="Deny always wins"
      description="If any matching deny rule covers a target, the message is hidden for it — regardless of rule order or specificity. Messages that match no rule at all are visible to admins only."
      class="mb-4"
    />
    <UAlert
      v-if="unmatched && unmatched.shown && unmatched.count > 0"
      color="warning"
      variant="subtle"
      icon="i-lucide-file-question"
      :title="`${unmatched.count} message(s) match no rule`"
      description="These are visible to admins only right now. Non-admin users exist on this instance."
      class="mb-4"
    />
    <UAlert v-if="error" color="error" variant="subtle" icon="i-lucide-triangle-alert" title="Could not load rules" :description="error" class="mb-3" />

    <div v-if="loading" class="space-y-3">
      <USkeleton v-for="i in 3" :key="i" class="h-28 w-full rounded-lg" />
    </div>
    <EmptyState v-else-if="!rules.length" icon="i-lucide-shield" color="neutral" title="No rules" description="Without rules, only admins see messages." />

    <div v-else class="space-y-3">
      <UCard v-for="r in rules" :key="r.id">
        <div class="flex flex-wrap items-start gap-3">
          <div class="flex-1 min-w-0">
            <div class="flex items-center gap-2 flex-wrap">
              <UBadge :color="r.kind === 'allow' ? 'success' : 'error'" variant="subtle">{{ r.kind.toUpperCase() }}</UBadge>
              <span class="text-sm text-dimmed font-mono truncate">{{ r.id }}</span>
              <UBadge v-if="r.id === 'rule_seed_allow_all'" color="warning" variant="subtle" size="sm">bootstrap seed</UBadge>
            </div>
            <div class="text-sm mt-2">When <span class="font-medium">{{ describeGroup(draftFromConditionGroup(r.match)) }}</span></div>
            <div class="text-xs text-dimmed mt-1">
              → {{ r.targets.map(targetLabel).join(', ') }}
            </div>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <USwitch size="sm" :model-value="r.enabled" aria-label="Toggle rule" @update:model-value="() => toggleEnabled(r)" />
            <UButton size="xs" variant="ghost" color="neutral" icon="i-lucide-pencil" aria-label="Edit rule" @click="startEdit(r)" />
            <UButton size="xs" variant="ghost" color="error" icon="i-lucide-trash-2" aria-label="Delete rule" @click="delTarget = r; delOpen = true" />
          </div>
        </div>
      </UCard>
    </div>

    <UModal v-model:open="editOpen" :title="editId ? 'Edit rule' : 'New visibility rule'" :ui="{ content: 'max-w-2xl' }">
      <template #body>
        <div class="space-y-4">
          <UAlert v-if="eError" color="error" variant="subtle" :title="eError" />
          <div class="flex items-center justify-between">
            <span class="text-xs text-muted">Edit this rule as structured fields or as raw YAML/JSON.</span>
            <UButton size="xs" variant="outline" color="neutral" :label="eRawMode ? 'Structured editor' : 'Raw YAML/JSON'" data-testid="rule-raw-toggle" @click="toggleRawMode" />
          </div>
          <div v-if="eRawMode" class="space-y-2" data-testid="rule-raw-editor">
            <UTextarea v-model="eRawText" :rows="16" class="w-full font-mono text-xs" spellcheck="false" aria-label="Rule YAML or JSON" />
            <p class="text-xs text-dimmed">Fields: kind (allow|deny), targets, match (condition group), enabled. YAML or JSON both accepted.</p>
          </div>
          <template v-if="!eRawMode">
          <UFormField label="Effect">
            <div class="flex gap-2">
              <UButton
                size="sm" :variant="eKind === 'allow' ? 'solid' : 'outline'"
                :color="eKind === 'allow' ? 'success' : 'neutral'" label="Allow"
                @click="eKind = 'allow'"
              />
              <UButton
                size="sm" :variant="eKind === 'deny' ? 'solid' : 'outline'"
                :color="eKind === 'deny' ? 'error' : 'neutral'" label="Deny"
                @click="eKind = 'deny'"
              />
            </div>
          </UFormField>

          <UFormField label="Visible to (targets)">
            <div class="space-y-2">
              <div v-for="(t, i) in eTargets" :key="i" class="flex gap-2 items-center">
                <USelectMenu
                  :model-value="t.kind" :items="targetKindItems" value-key="value" label-key="label" size="sm" class="w-28"
                  @update:model-value="(v: string) => { t.kind = v as 'anonymous' | 'user' | 'group'; t.targetId = '' }"
                />
                <USelectMenu
                  v-if="t.kind !== 'anonymous'"
                  :model-value="t.targetId" :items="targetValueItems(t.kind)" value-key="value" label-key="label"
                  size="sm" class="flex-1" placeholder="Pick target…"
                  @update:model-value="(v: string) => { t.targetId = v }"
                />
                <span v-else class="text-xs text-dimmed flex-1">shared anonymous identity</span>
                <UButton
                  icon="i-lucide-x" size="xs" variant="ghost" color="neutral" aria-label="Remove target"
                  :disabled="eTargets.length <= 1" @click="eTargets = eTargets.filter((_, j) => j !== i)"
                />
              </div>
              <UButton
                icon="i-lucide-plus" size="xs" variant="outline" color="neutral" label="Add target"
                @click="eTargets = [...eTargets, { kind: 'user', targetId: '' }]"
              />
            </div>
          </UFormField>

          <UFormField label="Match condition">
            <ConditionGroupBuilder v-model="eGroup" />
          </UFormField>

          <div class="flex items-center gap-2">
            <USwitch v-model="eEnabled" />
            <span class="text-sm">Enabled</span>
          </div>
          </template>
        </div>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2 w-full">
          <UButton color="neutral" variant="ghost" label="Cancel" @click="editOpen = false" />
          <UButton label="Save rule" @click="save" />
        </div>
      </template>
    </UModal>

    <UModal v-model:open="delOpen" title="Delete rule">
      <template #body>
        <p class="text-sm">
          Delete rule <span class="font-mono font-medium">{{ delTarget?.id }}</span>?
          Visibility is re-evaluated immediately at query time.
        </p>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2 w-full">
          <UButton color="neutral" variant="ghost" label="Cancel" @click="delOpen = false" />
          <UButton color="error" label="Delete" @click="doDelete" />
        </div>
      </template>
    </UModal>
  </div>
</template>
