<script setup lang="ts">
import type { MessageFilter } from '@mailcollect/shared'
import type { ThemePref } from '#shared/types'
import {
  buildConditionGroup, describeGroup, draftFromConditionGroup, emptyGroup,
  type DraftGroup,
} from '#shared/utils/condition-builder'
import { SHORTCUT_DEFS } from '#shared/utils/shortcuts'

const { user } = useSession()
const { prefs, patch } = usePrefs()
const { folders } = useFolders()
const toast = useToast()
const shortcutsOpen = useState<boolean>('shortcuts-open', () => false)

// ---------- filters ----------
interface FilterDraft {
  id: string | null
  order: number
  stop: boolean
  group: DraftGroup
  actionTypes: Array<'markRead' | 'moveTo' | 'delete' | 'star'>
  moveToFolderIds: string[]
  dirty: boolean
}

const filters = ref<MessageFilter[]>([])
const drafts = ref<FilterDraft[]>([])
const filtersLoading = ref(false)
const filtersError = ref('')

const folderItems = computed(() =>
  folders.value.filter(f => !f.system).map(f => ({ value: f.id, label: f.name })))

async function loadFilters() {
  filtersLoading.value = true
  filtersError.value = ''
  try {
    filters.value = await apiFetch<MessageFilter[]>('/api/v1/filters')
    drafts.value = filters.value.map(f => ({
      id: f.id,
      order: f.order,
      stop: f.stop,
      group: draftFromConditionGroup(f.match),
      actionTypes: f.actions.map(a => a.type),
      moveToFolderIds: f.actions.flatMap(a => a.type === 'moveTo' ? a.folderIds : []),
      dirty: false,
    }))
  } catch (e) {
    filtersError.value = errMessage(e)
  } finally {
    filtersLoading.value = false
  }
}

function addFilter() {
  drafts.value.push({
    id: null, order: drafts.value.length, stop: false, group: emptyGroup(),
    actionTypes: ['markRead'], moveToFolderIds: [], dirty: true,
  })
}

function removeFilter(index: number) {
  const d = drafts.value[index]
  drafts.value.splice(index, 1)
  if (d.id) void apiFetch(`/api/v1/filters/${d.id}`, { method: 'DELETE' }).catch(() => {})
}

function buildActions(d: FilterDraft) {
  const actions: Array<{ type: 'markRead' } | { type: 'delete' } | { type: 'star' } | { type: 'moveTo'; folderIds: string[] }> = []
  for (const t of d.actionTypes) {
    if (t === 'moveTo') {
      if (d.moveToFolderIds.length) actions.push({ type: 'moveTo', folderIds: d.moveToFolderIds })
    } else {
      actions.push({ type: t })
    }
  }
  return actions
}

async function saveFilter(index: number) {
  const d = drafts.value[index]
  const built = buildConditionGroup(d.group)
  if (!built.ok) {
    toast.add({ title: 'Invalid conditions', description: built.errors.join('; '), color: 'error' })
    return
  }
  const actions = buildActions(d)
  if (!actions.length) {
    toast.add({ title: 'Pick at least one action', color: 'error' })
    return
  }
  try {
    if (d.id) {
      await apiFetch<MessageFilter>(`/api/v1/filters/${d.id}`, {
        method: 'PATCH', body: { order: d.order, stop: d.stop, match: built.group, actions },
      })
    } else {
      await apiFetch<MessageFilter>('/api/v1/filters', {
        method: 'POST', body: { order: d.order, stop: d.stop, match: built.group, actions },
      })
    }
    toast.add({ title: 'Filter saved', color: 'success' })
    await loadFilters()
  } catch (e) {
    toast.add({ title: 'Save failed', description: errMessage(e), color: 'error' })
  }
}

async function runFilters() {
  try {
    const res = await apiFetch<{ applied: number }>('/api/v1/filters/run', { method: 'POST' })
    toast.add({ title: `Filters applied to ${res.applied} existing message(s)`, color: 'success' })
  } catch (e) {
    toast.add({ title: 'Run failed', description: errMessage(e), color: 'error' })
  }
}

onMounted(() => { void loadFilters() })

const themes: Array<{ value: ThemePref; label: string }> = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
]
</script>

<template>
  <div class="max-w-3xl mx-auto p-4 pb-16 space-y-8">
    <h1 class="text-xl font-semibold">Settings</h1>

    <!-- profile -->
    <section>
      <h2 class="text-sm font-semibold text-muted uppercase tracking-wide mb-3">Profile</h2>
      <UCard>
        <div class="flex items-center gap-4">
          <UAvatar :name="user?.name ?? user?.email ?? 'A'" size="lg" />
          <div>
            <div class="font-medium">{{ user?.name ?? 'Anonymous (shared identity)' }}</div>
            <div class="text-sm text-muted">{{ user?.email ?? 'unauthenticated' }}</div>
            <UBadge size="sm" :color="user?.role === 'admin' ? 'primary' : 'neutral'" variant="subtle" class="mt-1">
              {{ user?.role ?? 'anonymous' }}
            </UBadge>
          </div>
        </div>
        <p class="text-xs text-dimmed mt-3">
          Profile details and passwords are managed by administrators (Admin → Users).
        </p>
      </UCard>
    </section>

    <!-- appearance -->
    <section>
      <h2 class="text-sm font-semibold text-muted uppercase tracking-wide mb-3">Appearance</h2>
      <UCard>
        <UFormField label="Theme (stored in your profile, persists across devices)">
          <div class="flex gap-2">
            <UButton
              v-for="t in themes" :key="t.value"
              size="sm"
              :variant="prefs.theme === t.value ? 'solid' : 'outline'"
              :color="prefs.theme === t.value ? 'primary' : 'neutral'"
              :label="t.label"
              @click="patch({ theme: t.value })"
            />
          </div>
        </UFormField>
      </UCard>
    </section>

    <!-- shortcuts -->
    <section>
      <h2 class="text-sm font-semibold text-muted uppercase tracking-wide mb-3">Keyboard shortcuts</h2>
      <UCard>
        <div class="flex items-center justify-between">
          <div>
            <div class="text-sm font-medium">Enable mail-client shortcuts</div>
            <div class="text-xs text-dimmed">j/k, e, u, s, #, g i, ? — {{ SHORTCUT_DEFS.length }} bindings</div>
          </div>
          <USwitch :model-value="prefs.shortcutsEnabled" @update:model-value="(v: boolean) => patch({ shortcutsEnabled: v })" />
        </div>
        <UButton class="mt-3" size="xs" variant="outline" color="neutral" label="View cheatsheet" @click="shortcutsOpen = true" />
      </UCard>
    </section>

    <!-- mailbox behavior -->
    <section>
      <h2 class="text-sm font-semibold text-muted uppercase tracking-wide mb-3">Mailbox</h2>
      <UCard class="space-y-4">
        <div class="flex items-center justify-between">
          <div>
            <div class="text-sm font-medium">Threaded view (on by default)</div>
            <div class="text-xs text-dimmed">Group conversations via In-Reply-To / References</div>
          </div>
          <USwitch :model-value="prefs.threadingEnabled" @update:model-value="(v: boolean) => patch({ threadingEnabled: v })" />
        </div>
        <div class="flex items-center justify-between">
          <div>
            <div class="text-sm font-medium">Split view (list + preview)</div>
            <div class="text-xs text-dimmed">Desktop only; remembered per profile</div>
          </div>
          <USwitch :model-value="prefs.splitView" @update:model-value="(v: boolean) => patch({ splitView: v })" />
        </div>
        <div class="flex items-center justify-between">
          <div>
            <div class="text-sm font-medium">Last message tab</div>
            <div class="text-xs text-dimmed">Remembered: {{ prefs.lastMessageTab.toUpperCase() }}</div>
          </div>
        </div>
      </UCard>
    </section>

    <!-- filters -->
    <section>
      <div class="flex items-center justify-between mb-3">
        <h2 class="text-sm font-semibold text-muted uppercase tracking-wide">My filters</h2>
        <div class="flex gap-2">
          <UButton size="xs" variant="outline" color="neutral" icon="i-lucide-play" label="Run on existing" @click="runFilters" />
          <UButton size="xs" icon="i-lucide-plus" label="Add filter" @click="addFilter" />
        </div>
      </div>

      <UAlert v-if="filtersError" color="error" variant="subtle" icon="i-lucide-triangle-alert" title="Could not load filters" :description="filtersError" class="mb-3" />
      <div v-if="filtersLoading" class="space-y-3">
        <USkeleton v-for="i in 2" :key="i" class="h-40 w-full rounded-lg" />
      </div>

      <UEmptyState
        v-else-if="!drafts.length"
        icon="i-lucide-filter"
        color="neutral"
        title="No filters"
        description="Filters run automatically on new visible messages: mark read, move to label, star, or delete."
      />

      <div v-for="(d, i) in drafts" :key="d.id ?? `new-${i}`" class="mb-4">
        <UCard>
          <div class="flex items-center justify-between mb-3">
            <div class="text-sm font-medium">Filter #{{ d.order + 1 }}</div>
            <div class="flex items-center gap-2">
              <USwitch size="sm" :model-value="d.stop" color="warning" @update:model-value="(v: boolean) => { d.stop = v; d.dirty = true }" />
              <span class="text-xs text-dimmed">stop</span>
              <UButton icon="i-lucide-trash-2" size="xs" color="error" variant="ghost" aria-label="Delete filter" @click="removeFilter(i)" />
            </div>
          </div>

          <div class="text-xs text-dimmed mb-1">If</div>
          <ConditionGroupBuilder v-model="d.group" />

          <div class="text-xs text-dimmed mt-3 mb-1">Then</div>
          <div class="flex flex-wrap gap-2">
            <UButton
              v-for="a in (['markRead', 'star', 'moveTo', 'delete'] as const)" :key="a"
              size="xs"
              :variant="d.actionTypes.includes(a) ? 'solid' : 'outline'"
              :color="d.actionTypes.includes(a) ? 'primary' : 'neutral'"
              :label="a === 'markRead' ? 'Mark read' : a === 'star' ? 'Star' : a === 'moveTo' ? 'Move to label' : 'Delete'"
              @click="d.actionTypes = d.actionTypes.includes(a) ? d.actionTypes.filter(x => x !== a) : [...d.actionTypes, a]; d.dirty = true"
            />
          </div>
          <USelectMenu
            v-if="d.actionTypes.includes('moveTo')"
            v-model="d.moveToFolderIds"
            :items="folderItems"
            value-key="value"
            label-key="label"
            multiple
            placeholder="Choose labels…"
            class="mt-2 w-full sm:w-72"
          />

          <div class="flex items-center justify-between mt-3">
            <div class="text-xs text-dimmed truncate max-w-[60%]">
              {{ describeGroup(d.group) }}
            </div>
            <UButton size="sm" :label="d.id ? 'Save' : 'Create'" @click="saveFilter(i)" />
          </div>
        </UCard>
      </div>
    </section>
  </div>

  <ShortcutsOverlay />
</template>
