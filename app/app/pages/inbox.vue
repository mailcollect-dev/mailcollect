<script setup lang="ts">
import { isEditableTarget, resolveShortcut } from '#shared/utils/shortcuts'
import type { TemplateGroup, WsEvent } from '@mailcollect/shared'

const msgs = useMessages()
const templatesOn = ref(false)
const templateGroups = ref<TemplateGroup[]>([])
async function loadTemplates() {
  try {
    const res = await apiFetch<{ groups: TemplateGroup[] }>('/api/v1/templates')
    templateGroups.value = res.groups ?? []
  } catch {
    templateGroups.value = []
  }
}
watch(templatesOn, (on) => { if (on) void loadTemplates() })
const visibleGroups = computed(() =>
  templateGroups.value
    .map(g => ({ ...g, ids: g.messageIds.filter(id => msgs.findItem(id)) }))
    .filter(g => g.ids.length > 1),
)
const { prefs, patch } = usePrefs()
const { refresh: refreshFolders, moveDestinations } = useFolders()
const live = useLiveUpdates()
const toast = useToast()
const shortcutsOpen = useState<boolean>('shortcuts-open', () => false)
const route = useRoute()

const selectedId = ref<string | null>(typeof route.query.m === 'string' ? route.query.m : null)

const folderLabel = computed(() => {
  if (msgs.q.value) return `Search: “${msgs.q.value}”`
  const f = msgs.folder.value
  return f.charAt(0).toUpperCase() + f.slice(1)
})

// ---------- load / refresh wiring ----------
watch([msgs.folder, msgs.q, msgs.threading], () => {
  selectedId.value = null
  msgs.clearChecked()
  moveSel.value = []
  void msgs.load()
})
onMounted(() => {
  // perf: start the live transport first (non-blocking connect) so the socket
  // handshake overlaps the initial list fetch instead of queueing behind it
  live.start(liveHandler)
  void msgs.load()
})
function liveHandler(ev: WsEvent) {
  if (ev.type === 'message_ingested') {
    // real-client behavior: insert arriving mail in place. Only defer to
    // the "N new" pill when the reader has scrolled away from the top —
    // inserting there would shift the list under their reading position.
    if (msgs.listAtTop.value) void msgs.onIngested(ev.message)
    else msgs.newCount.value += 1
    void refreshFolders()
  } else if (ev.type === 'rule_changed') {
    void msgs.load()
    void refreshFolders()
  }
}
// L4: unregister ONLY this page's handler — the layout's subscription keeps
// the transport (and the truthful topbar badge) alive on other pages.
onBeforeUnmount(() => live.stop(liveHandler))

// live refresh pill + periodic folder counts refresh
let countsTimer: ReturnType<typeof setInterval> | null = null
onMounted(() => {
  countsTimer = setInterval(() => { void refreshFolders().catch(() => {}) }, 10000)
})
onBeforeUnmount(() => { if (countsTimer) clearInterval(countsTimer) })

// ---------- selection ----------
function isDesktop() {
  return window.matchMedia('(min-width: 1024px)').matches
}

async function select(id: string | null) {
  selectedId.value = id
  if (id && isDesktop()) {
    await router.replace({ query: { ...route.query, m: id } })
  }
}

const router = useRouter()

function openMessage(id: string) {
  if (isDesktop() && prefs.value.splitView) void select(id)
  else void navigateTo(`/messages/${id}`)
}

// ---------- shortcuts ----------
let pending: string[] = []
function onKeydown(e: KeyboardEvent) {
  if (isEditableTarget(e.target)) return
  if (shortcutsOpen.value && e.key === 'Escape') { shortcutsOpen.value = false; return }
  if (!prefs.value.shortcutsEnabled && e.key !== '?') return
  const match = resolveShortcut(pending, e.key)
  pending = match.pending
  if (!match.action) return
  e.preventDefault()
  void runShortcut(match.action)
}

async function runShortcut(action: string) {
  const ids = msgs.orderedIds.value
  const idx = selectedId.value ? ids.indexOf(selectedId.value) : -1
  switch (action) {
    case 'next': if (ids.length) await select(ids[Math.min(idx + 1, ids.length - 1)]); break
    case 'prev': if (ids.length) await select(ids[Math.max(idx - 1, 0)]); break
    case 'open': if (selectedId.value) await navigateTo(`/messages/${selectedId.value}`); break
    case 'archive': {
      if (!selectedId.value) { toast.add({ title: 'Select a message first', color: 'info' }); break }
      const id = selectedId.value
      try {
        const prev = await msgs.archive(id)
        if (prev !== null) archivedToast(id, prev)
      } catch (e) {
        toast.add({ title: 'Action failed', description: (e as Error).message, color: 'error' })
      }
      if (selectedId.value) await select(ids[idx + 1] ?? ids[idx - 1] ?? null)
      void refreshFolders()
      break
    }
    case 'unread': await act(() => msgs.setRead(selectedId.value!, false), 'Marked unread'); break
    case 'star': await act(() => msgs.toggleStar(selectedId.value!), null); break
    case 'delete': await act(() => msgs.remove(selectedId.value!), 'Deleted')
      await select(null)
      void refreshFolders()
      break
    case 'goInbox':
      msgs.folder.value = 'inbox'
      msgs.q.value = ''
      await navigateTo('/inbox')
      break
    case 'toggleThreads': void patch({ threadingEnabled: !prefs.value.threadingEnabled }); break
    case 'search':
      document.querySelector<HTMLInputElement>('input[aria-label="Search mail"]')?.focus()
      break
    case 'help': shortcutsOpen.value = !shortcutsOpen.value; break
  }
}

// Archived toast carries Undo: restore the previous folder set and refetch
// the current view so the row reappears immediately.
function archivedToast(id: string, prevFolderIds: string[]) {
  toast.add({
    title: 'Archived',
    color: 'success',
    timeout: 8000,
    actions: [{ label: 'Undo', color: 'neutral', variant: 'soft', onClick: () => void undoArchive(id, prevFolderIds) }],
  })
}

async function undoArchive(id: string, prevFolderIds: string[]) {
  try {
    await msgs.restoreFolders(id, prevFolderIds)
    await refreshFolders()
    toast.add({ title: 'Restored to Inbox', color: 'info' })
  } catch (e) {
    toast.add({ title: 'Undo failed', description: (e as Error).message, color: 'error' })
  }
}

async function act(fn: () => Promise<void>, successTitle: string | null) {
  if (!selectedId.value) {
    toast.add({ title: 'Select a message first', color: 'info' })
    return
  }
  try {
    await fn()
    if (successTitle) toast.add({ title: successTitle, color: 'success' })
  } catch (e) {
    toast.add({ title: 'Action failed', description: (e as Error).message, color: 'error' })
  }
}

// ---------- batch 'Move to folder' (REPLACE membership; distinct from the
// additive 'Add label' filters on the settings page and from Archive) ----------
const moveSel = ref<string[]>([])
const checkedCount = computed(() => msgs.checkedIds.value.length)

function targetLabel(ids: string[]): string {
  if (ids.length === 1) return moveDestinations.value.find(f => f.value === ids[0])?.label ?? ids[0]
  return `${ids.length} folders`
}

const deleteOpen = ref(false)
const deletingBatch = ref(false)
async function deleteChecked() {
  const ids = [...msgs.checkedIds.value]
  if (!ids.length) return
  deleteOpen.value = false
  deletingBatch.value = true
  msgs.clearChecked()
  const { ok, failed } = await msgs.removeMany(ids)
  deletingBatch.value = false
  if (ok) toast.add({ title: `${ok} message${ok === 1 ? '' : 's'} deleted`, color: 'success' })
  if (failed) toast.add({ title: `${failed} delete${failed === 1 ? '' : 's'} failed`, description: 'Some messages could not be deleted.', color: 'error' })
  void refreshFolders()
}

async function moveChecked() {
  const ids = [...msgs.checkedIds.value]
  const targets = [...moveSel.value]
  if (!ids.length || !targets.length) return
  // capture previous membership BEFORE each patch (undo contract)
  const entries: Array<{ id: string; folderIds: string[] }> = []
  for (const id of ids) {
    const cur = msgs.findItem(id)
    try {
      await msgs.moveToFolders(id, targets)
      if (cur) entries.push({ id, folderIds: [...cur.folderIds] })
    } catch { /* count failures below */ }
  }
  const failed = ids.length - entries.length
  msgs.clearChecked()
  moveSel.value = []
  toast.add({
    title: entries.length
      ? `Moved ${entries.length} message${entries.length === 1 ? '' : 's'} to ${targetLabel(targets)}`
      : 'Move failed',
    ...(failed && entries.length ? { description: `${failed} of ${ids.length} failed` } : {}),
    color: entries.length ? (failed ? 'warning' : 'success') : 'error',
    timeout: 8000,
    actions: entries.length
      ? [{ label: 'Undo', color: 'neutral', variant: 'soft', onClick: () => void undoMoveAll(entries) }]
      : [],
  })
  void refreshFolders()
}

async function undoMoveAll(entries: Array<{ id: string; folderIds: string[] }>) {
  try {
    await msgs.restoreFoldersAll(entries)
    await refreshFolders()
    toast.add({ title: 'Move undone', color: 'info' })
  } catch (e) {
    toast.add({ title: 'Undo failed', description: (e as Error).message, color: 'error' })
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))

// ---------- view toggles ----------
function toggleThreads() { void patch({ threadingEnabled: !prefs.value.threadingEnabled }) }
function toggleSplit() { void patch({ splitView: !prefs.value.splitView }) }
</script>

<template>
  <div class="flex flex-col h-[calc(100vh-3.5rem)]">
    <div class="flex items-center gap-2 px-3 py-2 border-b border-default flex-wrap">
      <h1 class="text-sm font-semibold mr-1">{{ folderLabel }}</h1>
      <UButton
        size="xs" color="neutral"
        data-testid="templates-toggle"
        :variant="templatesOn ? 'solid' : 'ghost'"
        icon="i-lucide-copy"
        label="Templates"
        title="Group messages that share a detected template"
        @click="templatesOn = !templatesOn"
      />
      <UButton
        :icon="prefs.threadingEnabled ? 'i-lucide-git-merge' : 'i-lucide-list'"
        :label="prefs.threadingEnabled ? 'Threaded' : 'Flat'"
        class="min-h-7"
        :title="`Toggle threading (t)`"
        @click="toggleThreads"
      />
      <UButton
        size="xs" variant="ghost" color="neutral"
        icon="i-lucide-columns-2"
        :label="prefs.splitView ? 'Split on' : 'Split off'"
        class="hidden lg:inline-flex"
        @click="toggleSplit"
      />
      <!-- batch 'Move to folder' toolbar: appears with checkbox selection;
           REPLACE semantics picker (NOT the additive 'Add label' filters) -->
      <template v-if="checkedCount">
        <span class="text-xs text-muted whitespace-nowrap" data-testid="selection-count">
          {{ checkedCount }} selected
        </span>
        <USelectMenu
          v-model="moveSel"
          :items="moveDestinations"
          value-key="value"
          label-key="label"
          multiple
          size="xs"
          placeholder="Move to folder…"
          aria-label="Move to folder"
          class="w-44"
          data-testid="inbox-move-picker"
        />
        <UButton
          size="xs" color="primary" variant="soft"
          icon="i-lucide-folder-input"
          label="Move"
          :disabled="!moveSel.length"
          data-testid="inbox-move-apply"
          title="Move selected messages to the chosen folder(s) — replaces their folder membership"
          @click="moveChecked"
        />
        <UButton
          size="xs" color="error" variant="soft"
          icon="i-lucide-trash-2"
          label="Delete"
          data-testid="inbox-delete-apply"
          title="Delete selected messages from your mailbox"
          @click="deleteOpen = true"
        />
        <UButton
          size="xs" variant="ghost" color="neutral"
          label="Clear"
          @click="msgs.clearChecked()"
        />
      </template>
      <UButton
        v-if="msgs.newCount.value"
        size="xs" color="primary" variant="soft"
        icon="i-lucide-arrow-up"
        :label="`${msgs.newCount.value} new`"
        data-testid="new-mail-pill"
        class="ml-auto"
        @click="msgs.requestScrollTop(); msgs.load(); refreshFolders()"
      />
      <UButton
        size="xs" variant="ghost" color="neutral" icon="i-lucide-key-round"
        aria-label="Keyboard shortcuts" class="ml-auto min-h-7 min-w-7" @click="shortcutsOpen = true"
      />
    </div>

    <div class="flex flex-1 min-h-0">
      <section
        class="h-full w-full lg:w-[26rem] xl:w-[30rem] lg:border-r border-default overflow-hidden"
        :class="selectedId && prefs.splitView ? 'lg:hidden xl:block' : ''"
        aria-label="Message list"
      >
        <div v-if="templatesOn" class="p-3 border-b border-default space-y-2" data-testid="template-groups">
          <div class="text-xs text-muted">Template groups on this page ({{ visibleGroups.length }})</div>
          <div v-if="visibleGroups.length === 0" class="text-xs text-dimmed">
            No messages on this page share a detected template yet.
          </div>
          <button
            v-for="g in visibleGroups"
            :key="g.templateId"
            class="w-full text-left rounded-md border border-default p-2 hover:bg-elevated/50"
            @click="openMessage(g.ids[0]!)"
          >
            <div class="text-sm font-medium truncate">{{ g.label }}</div>
            <div class="text-xs text-muted">{{ g.count }} messages · {{ g.senderDomain ?? 'unknown sender' }}</div>
          </button>
        </div>
        <MessageList :selected-id="selectedId" @select="openMessage" @star="id => act(() => msgs.toggleStar(id), null)" />
      </section>

      <section
        v-if="selectedId && prefs.splitView"
        class="hidden flex-1 min-w-0 h-full"
        :class="[selectedId ? 'block' : 'hidden', prefs.splitView ? 'lg:block' : 'hidden']"
        aria-label="Message preview"
      >
        <MessageView :id="selectedId" @deleted="select(null)" @archived="select(null)" />
      </section>

      <div
        v-else
        class="hidden lg:flex flex-1 items-center justify-center text-center p-8"
      >
        <EmptyState
          icon="i-lucide-mail-open"
          color="neutral"
          title="Select a message"
          description="Pick a message to preview it here, or press j / k to move through the list."
        />
      </div>
    </div>
  </div>

  <ShortcutsOverlay />
    <UModal v-model:open="deleteOpen" :title="`Delete ${checkedCount} message${checkedCount === 1 ? '' : 's'}?`">
      <template #body>
        <p class="text-sm text-muted">Removes {{ checkedCount }} message{{ checkedCount === 1 ? '' : 's' }} from your mailbox only (other users keep theirs). This cannot be undone.</p>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2 w-full">
          <UButton color="neutral" variant="ghost" @click="deleteOpen = false">Cancel</UButton>
          <UButton color="error" icon="i-lucide-trash-2" :loading="deletingBatch" data-testid="confirm-batch-delete" @click="deleteChecked">Delete</UButton>
        </div>
      </template>
    </UModal>

</template>
