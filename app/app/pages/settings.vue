<script setup lang="ts">
import type { FiltersRunResult } from '@mailcollect/shared'
import type { MessageFilter } from '@mailcollect/shared'
import type { ApiTokenInfo, ThemePref } from '#shared/types'
import {
  buildConditionGroup, describeGroup, draftFromConditionGroup, emptyGroup,
  type DraftGroup,
} from '#shared/utils/condition-builder'
import { SHORTCUT_DEFS } from '#shared/utils/shortcuts'
import { readBrowserNotifyChoice, writeBrowserNotifyChoice } from '#shared/utils/notify'
import { buildSubscribeBody, normalizeCriteria, urlBase64ToUint8Array } from '#shared/utils/push'

const { user } = useSession()
const { prefs, patch } = usePrefs()
const { systemTheme } = useSystemTheme()
const { folders } = useFolders()
const toast = useToast()
const shortcutsOpen = useState<boolean>('shortcuts-open', () => false)

// ---------- browser notifications (lite, per-browser opt-in) ----------
const notifyChoice = ref(false)
const notifyPermission = ref<'granted' | 'denied' | 'default' | 'unsupported'>('unsupported')
function syncNotifyState() {
  if (typeof window === 'undefined') return
  notifyChoice.value = readBrowserNotifyChoice(window.localStorage)
  notifyPermission.value = 'Notification' in window
    ? (Notification.permission as 'granted' | 'denied' | 'default')
    : 'unsupported'
}
onMounted(syncNotifyState)
async function setBrowserNotify(on: boolean) {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    toast.add({ title: 'This browser does not support notifications', color: 'error' })
    return
  }
  if (on) {
    const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission()
    notifyPermission.value = perm
    if (perm !== 'granted') {
      writeBrowserNotifyChoice(window.localStorage, false)
      notifyChoice.value = false
      toast.add({ title: 'Notifications blocked by the browser', description: 'Allow notifications for this site in your browser settings.', color: 'error' })
      return
    }
    writeBrowserNotifyChoice(window.localStorage, true)
    notifyChoice.value = true
  } else {
    writeBrowserNotifyChoice(window.localStorage, false)
    notifyChoice.value = false
  }
}

// ---------- full Web Push (post-v1: service worker + VAPID + per-user criteria) ----------
const pushSupported = ref(false)
const pushConfig = ref<{ enabled: boolean; publicKey: string | null; subject: string | null } | null>(null)
const pushSubscribed = ref(false)
const pushBusy = ref(false)
const pushMode = ref<'all' | 'criteria'>('all')
const pushFrom = ref('')
const pushSubject = ref('')

function syncPushSupport() {
  if (typeof window === 'undefined') return
  pushSupported.value = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
}

async function refreshPushState() {
  try {
    pushConfig.value = await apiFetch('/api/v1/push/config')
  } catch {
    pushConfig.value = null
  }
  if (!pushSupported.value) return
  try {
    const reg = await navigator.serviceWorker.getRegistration('/sw.js')
    const sub = reg ? await reg.pushManager.getSubscription() : null
    pushSubscribed.value = Boolean(sub)
  } catch {
    pushSubscribed.value = false
  }
}

onMounted(async () => {
  syncPushSupport()
  await refreshPushState()
})

function currentPushCriteria() {
  return normalizeCriteria({ mode: pushMode.value, fromContains: pushFrom.value, subjectContains: pushSubject.value })
}

async function enablePush(on: boolean) {
  if (pushBusy.value) return
  pushBusy.value = true
  try {
    if (on) {
      if (!pushSupported.value || !pushConfig.value?.enabled || !pushConfig.value.publicKey) {
        toast.add({ title: 'Push notifications are unavailable', description: 'This browser or server does not support Web Push.', color: 'error' })
        return
      }
      const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission()
      if (perm !== 'granted') {
        toast.add({ title: 'Notifications blocked by the browser', color: 'error' })
        return
      }
      const reg = await navigator.serviceWorker.register('/sw.js')
      await navigator.serviceWorker.ready
      const existing = await reg.pushManager.getSubscription()
      const sub = existing ?? await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(pushConfig.value.publicKey),
      })
      const json = sub.toJSON()
      const keys = json.keys ?? {}
      if (!json.endpoint || !keys.p256dh || !keys.auth) {
        toast.add({ title: 'Browser returned an incomplete push subscription', color: 'error' })
        return
      }
      const body = buildSubscribeBody(
        { endpoint: json.endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } },
        currentPushCriteria(),
      )
      await apiFetch('/api/v1/push/subscribe', { method: 'POST', body })
      pushSubscribed.value = true
      toast.add({ title: 'Push notifications enabled', color: 'success' })
    } else {
      const reg = await navigator.serviceWorker.getRegistration('/sw.js')
      const sub = reg ? await reg.pushManager.getSubscription() : null
      if (sub) {
        await apiFetch('/api/v1/push/subscribe', { method: 'DELETE', body: { endpoint: sub.endpoint } }).catch(() => null)
        await sub.unsubscribe()
      }
      pushSubscribed.value = false
      toast.add({ title: 'Push notifications disabled', color: 'info' })
    }
  } catch (e) {
    toast.add({ title: 'Push setup failed', description: errMessage(e), color: 'error' })
  } finally {
    pushBusy.value = false
  }
}

async function savePushCriteria() {
  if (pushBusy.value) return
  pushBusy.value = true
  try {
    await apiFetch('/api/v1/push/criteria', { method: 'PATCH', body: { criteria: currentPushCriteria() } })
    toast.add({ title: 'Push criteria saved', color: 'success' })
  } catch (e) {
    toast.add({ title: 'Could not save push criteria', description: errMessage(e), color: 'error' })
  } finally {
    pushBusy.value = false
  }
}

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
    filters.value = asItems<MessageFilter>(await apiFetch('/api/v1/filters'))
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
    // integ-fix2 L1: canonical FiltersRunResult payload (backend shape) — the
    // toast reports what the server actually did, mock or real backend alike.
    const res = await apiFetch<FiltersRunResult>('/api/v1/filters/run', { method: 'POST' })
    toast.add({
      title: `Filters ran on ${res.messagesProcessed} message(s)`,
      description: `${res.messagesChanged} message(s) changed · ${res.filtersApplied} filter action(s) applied`,
      color: 'success',
    })
  } catch (e) {
    toast.add({ title: 'Run failed', description: errMessage(e), color: 'error' })
  }
}

onMounted(() => { void loadFilters(); void loadTokens() })

// ---------- API tokens ----------
// Personal access tokens (PROJECT_NOTES "API Tokens"): created via
// POST /auth/tokens — the plaintext is returned exactly once, the list
// endpoint only ever exposes the display prefix.
const tokens = ref<ApiTokenInfo[]>([])
const tokensLoading = ref(false)
const tokensError = ref('')
const tokForm = reactive({ label: '', expires: '' })
const createdToken = ref<{ token: string; info: ApiTokenInfo } | null>(null)

async function loadTokens() {
  if (!user.value) return
  tokensLoading.value = true
  tokensError.value = ''
  try {
    tokens.value = asItems<ApiTokenInfo>(await apiFetch('/api/v1/auth/tokens'))
  } catch (e) {
    tokensError.value = errMessage(e)
  } finally {
    tokensLoading.value = false
  }
}

async function createToken() {
  try {
    const expiresAt = tokForm.expires ? new Date(`${tokForm.expires}T23:59:59`).toISOString() : null
    const res = await apiFetch<{ token: string; info: ApiTokenInfo }>('/api/v1/auth/tokens', {
      method: 'POST',
      body: { label: tokForm.label.trim() || 'unnamed', ...(expiresAt ? { expiresAt } : {}) },
    })
    createdToken.value = res
    Object.assign(tokForm, { label: '', expires: '' })
    await loadTokens()
  } catch (e) {
    toast.add({ title: 'Token create failed', description: errMessage(e), color: 'error' })
  }
}

async function revokeToken(t: ApiTokenInfo) {
  try {
    await apiFetch(`/api/v1/auth/tokens/${t.id}`, { method: 'DELETE' })
    toast.add({ title: `Token “${t.label}” revoked`, color: 'success' })
    if (createdToken.value?.info.id === t.id) createdToken.value = null
    await loadTokens()
  } catch (e) {
    toast.add({ title: 'Revoke failed', description: errMessage(e), color: 'error' })
  }
}

async function copyToken() {
  if (!createdToken.value) return
  try {
    await navigator.clipboard.writeText(createdToken.value.token)
    toast.add({ title: 'Token copied to clipboard', color: 'success' })
  } catch {
    toast.add({ title: 'Clipboard unavailable', color: 'error' })
  }
}

const themes: Array<{ value: ThemePref; label: string; icon: string }> = [
  { value: 'system', label: 'Auto', icon: 'i-lucide-sun-moon' },
  { value: 'light', label: 'Light', icon: 'i-lucide-sun' },
  { value: 'dark', label: 'Dark', icon: 'i-lucide-moon' },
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
          <div class="flex flex-wrap items-center gap-2">
            <UButton
              v-for="t in themes" :key="t.value"
              size="sm"
              :icon="t.icon"
              :variant="prefs.theme === t.value ? 'solid' : 'outline'"
              :color="prefs.theme === t.value ? 'primary' : 'neutral'"
              :label="t.label"
              @click="patch({ theme: t.value })"
            />
          </div>
          <p class="text-xs text-dimmed mt-2">
            System is currently {{ systemTheme === 'dark' ? 'Dark' : 'Light' }}.
            <template v-if="prefs.theme === 'system'">Auto follows it automatically.</template>
            <template v-else-if="prefs.theme === systemTheme">Your selected mode matches the system setting.</template>
          </p>
        </UFormField>
      </UCard>
    </section>

    <!-- browser notifications (lite) -->
    <section>
      <h2 class="text-sm font-semibold text-muted uppercase tracking-wide mb-3">Notifications</h2>
      <UCard>
        <div class="flex items-start justify-between gap-4">
          <div>
            <div class="text-sm font-medium">Browser notifications for new mail</div>
            <div class="text-xs text-dimmed">
              Shows a desktop notification (sender + subject) when this browser receives a live
              arrival. Opt-in per browser; click the notification to open the message.
            </div>
            <div v-if="notifyPermission === 'denied'" class="text-xs text-warning mt-1">
              Blocked by the browser — allow notifications for this site to enable.
            </div>
            <div v-else-if="notifyPermission === 'unsupported'" class="text-xs text-dimmed mt-1">
              This browser does not support the Notification API.
            </div>
          </div>
          <USwitch
            :model-value="notifyChoice"
            data-testid="browser-notify-toggle"
            @update:model-value="(v: boolean) => setBrowserNotify(v)"
          />
        </div>
      </UCard>
      <UCard class="mt-3">
        <div class="flex items-start justify-between gap-4">
          <div>
            <div class="text-sm font-medium">Background push notifications (Web Push)</div>
            <div class="text-xs text-dimmed">
              The server pushes new-message notifications through a service worker, so they arrive
              even when this tab is closed. Criteria filter what you are notified about.
            </div>
            <div v-if="!pushSupported" class="text-xs text-dimmed mt-1">This browser does not support Web Push.</div>
            <div v-else-if="pushConfig && !pushConfig.enabled" class="text-xs text-warning mt-1">Push is disabled on this server.</div>
          </div>
          <USwitch
            :model-value="pushSubscribed"
            :disabled="pushBusy || !pushSupported || !pushConfig?.enabled"
            data-testid="push-toggle"
            @update:model-value="(v: boolean) => enablePush(v)"
          />
        </div>
        <div class="mt-3 grid gap-2 sm:grid-cols-3">
          <USelect
            v-model="pushMode"
            :items="[{ value: 'all', label: 'All new mail I can see' }, { value: 'criteria', label: 'Only matching mail' }]"
            value-key="value"
            size="sm"
            aria-label="Push criteria mode"
          />
          <UInput v-model="pushFrom" size="sm" placeholder="From contains…" :disabled="pushMode !== 'criteria'" />
          <UInput v-model="pushSubject" size="sm" placeholder="Subject contains…" :disabled="pushMode !== 'criteria'" />
        </div>
        <UButton
          class="mt-2"
          size="xs"
          variant="outline"
          color="neutral"
          label="Save push criteria"
          :disabled="!pushSubscribed || pushBusy"
          data-testid="push-save-criteria"
          @click="savePushCriteria"
        />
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

    <!-- API tokens -->
    <section v-if="user">
      <h2 class="text-sm font-semibold text-muted uppercase tracking-wide mb-3">API tokens</h2>
      <p class="text-sm text-muted mb-3">
        Personal access tokens for the REST API (<code class="font-mono text-xs">Authorization: Bearer &lt;token&gt;</code>).
        Tokens carry your account's permissions and can be revoked at any time.
      </p>
      <UAlert
        v-if="createdToken"
        color="warning" variant="subtle" icon="i-lucide-key-round"
        title="Copy this token now — it is shown only once"
        description="MailCollect keeps only a hash; the plaintext cannot be retrieved later. Lost tokens must be recreated."
        class="mb-3"
      >
        <template #actions>
          <UButton size="xs" variant="outline" color="warning" icon="i-lucide-copy" label="Copy token" @click="copyToken" />
        </template>
      </UAlert>
      <UCard>
        <div
          v-if="createdToken"
          class="font-mono text-sm break-all rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 mb-3"
          data-testid="token-plaintext"
        >{{ createdToken.token }}</div>

        <UAlert v-if="tokensError" color="error" variant="subtle" icon="i-lucide-triangle-alert" title="Could not load tokens" :description="tokensError" class="mb-3" />
        <div v-if="tokensLoading" class="space-y-2 mb-3">
          <USkeleton v-for="i in 2" :key="i" class="h-10 w-full rounded" />
        </div>
        <div v-else-if="!tokens.length" class="text-sm text-dimmed mb-3">No tokens yet.</div>
        <div v-else class="divide-y divide-default mb-3">
          <div v-for="t in tokens" :key="t.id" class="flex items-center gap-3 py-2">
            <div class="min-w-0 flex-1">
              <div class="text-sm font-medium truncate">{{ t.label }}</div>
              <div class="text-xs text-dimmed font-mono">{{ t.prefix }}</div>
            </div>
            <span class="text-xs text-dimmed hidden sm:inline">created {{ t.createdAt.slice(0, 10) }}</span>
            <UBadge size="sm" variant="subtle" :color="t.expiresAt ? 'neutral' : 'success'">
              {{ t.expiresAt ? `expires ${t.expiresAt.slice(0, 10)}` : 'no expiry' }}
            </UBadge>
            <UButton
              size="xs" variant="ghost" color="error" icon="i-lucide-trash-2"
              class="min-h-7 min-w-7"
              :aria-label="`Revoke token ${t.label}`"
              @click="revokeToken(t)"
            />
          </div>
        </div>

        <div class="flex flex-wrap items-end gap-2">
          <UFormField label="Label" class="grow sm:grow-0 sm:w-52">
            <UInput v-model="tokForm.label" placeholder="e.g. ci-pipeline" data-testid="token-label" />
          </UFormField>
          <UFormField label="Expires (optional)">
            <UInput v-model="tokForm.expires" type="date" data-testid="token-expires" />
          </UFormField>
          <UButton icon="i-lucide-plus" label="Create token" @click="createToken" />
        </div>
        <p class="text-xs text-dimmed mt-3">
          The plaintext token is displayed exactly once at creation; the list only ever shows its prefix.
        </p>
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

      <EmptyState
        v-else-if="!drafts.length"
        icon="i-lucide-filter"
        color="neutral"
        title="No filters"
        description="Filters run automatically on new visible messages: mark read, add a label, star, or delete."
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
              :label="a === 'markRead' ? 'Mark read' : a === 'star' ? 'Star' : a === 'moveTo' ? 'Add label' : 'Delete'"
              @click="d.actionTypes = d.actionTypes.includes(a) ? d.actionTypes.filter(x => x !== a) : [...d.actionTypes, a]; d.dirty = true"
            />
          </div>
          <UFormField v-if="d.actionTypes.includes('moveTo')" label="Labels to add">
            <USelectMenu
              v-model="d.moveToFolderIds"
              id="filter-add-labels"
              :items="folderItems"
              value-key="value"
              label-key="label"
              multiple
              placeholder="Choose labels…"
              class="mt-1 w-full sm:w-72"
            />
          </UFormField>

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
