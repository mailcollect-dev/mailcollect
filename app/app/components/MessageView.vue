<script setup lang="ts">
const props = defineProps<{ id: string }>()
const emit = defineEmits<{ (e: 'deleted'): void; (e: 'archived'): void }>()

import type { MessageAnalysisView, MessageDetail } from '@mailcollect/shared'
import type { MessageTab } from '#shared/types'
import { formatFullDate, formatSize, displayName, headersToText, headerCase } from '#shared/utils/format'

const msgs = useMessages()
const { refresh: refreshFolders, moveDestinations } = useFolders()
const { prefs, setTab } = usePrefs()
const toast = useToast()

const detail = ref<MessageDetail | null>(null)
const loading = ref(false)
const loadError = ref('')
const raw = ref<string>('')
const activeTab = ref<MessageTab>(prefs.value.lastMessageTab)
const allowImages = ref(false)

// ---- analysis tab (Mailpit parity: link check, compat score, spam, screenshots) ----
const analysis = ref<MessageAnalysisView | null>(null)
const analysisLoading = ref(false)
const analysisError = ref('')
const rerunLoading = ref(false)
// ---- attachment preview modal (PDF iframe / image) ----
const preview = ref<{ filename: string; mimeType: string; url: string } | null>(null)
const previewOpen = ref(false)

async function loadMessage(id: string) {
  loading.value = true
  loadError.value = ''
  raw.value = ''
  allowImages.value = false
  analysis.value = null
  analysisError.value = ''
  try {
    const d = await apiFetch<MessageDetail>(`/api/v1/messages/${id}`)
    detail.value = d
    if (activeTab.value === 'analysis') void loadAnalysis(id)
    if (!d.read) {
      await apiFetch(`/api/v1/messages/${id}/state`, { method: 'PATCH', body: { read: true } }).catch(() => {})
      msgs.localUpdate(id, { read: true })
    }
  } catch (e) {
    detail.value = null
    loadError.value = errMessage(e)
  } finally {
    loading.value = false
  }
}

// NB: not fetched during setup on the server — this watch is never awaited
// into the SSR payload anyway (no useAsyncData), and firing it in SSR leaked
// [NUXT_E1001] logs when the render closed before the await resumed
// (critic-app-3 F10 residual). Loading starts after mount so the client's
// first render matches the server HTML (no hydration mismatch).
watch(() => props.id, id => void loadMessage(id))
onMounted(() => void loadMessage(props.id))

const tabDefs: Array<{ id: MessageTab; label: string; icon: string }> = [
  { id: 'html', label: 'HTML', icon: 'i-lucide-globe' },
  { id: 'text', label: 'Text', icon: 'i-lucide-file-text' },
  { id: 'headers', label: 'Headers', icon: 'i-lucide-mail-check' },
  { id: 'raw', label: 'Raw MIME', icon: 'i-lucide-scroll' },
  { id: 'analysis', label: 'Analysis', icon: 'i-lucide-flask-conical' },
]

async function ensureRaw() {
  if (raw.value || !detail.value) return
  try {
    // responseType:'text' — the backend serves the .eml as
    // application/octet-stream (the app proxy forwards it verbatim), and
    // without an explicit type ofetch hands back a Blob that renders as
    // "[object Blob]".
    raw.value = await apiFetch<string>(`/api/v1/messages/${detail.value.id}/raw`, { responseType: 'text' })
  } catch (e) {
    raw.value = `— failed to load raw source: ${errMessage(e)}`
  }
}

// Headers tab: label + value rows straight from the API's structured
// detail.headers (parsed header set, in original order).
const headerRows = computed(() => detail.value?.headers ?? [])
const headersText = computed(() => headersToText(headerRows.value))

function compareWith() {
  if (!id.value) return
  void navigateTo(`/compare?a=${encodeURIComponent(id.value)}`)
}

function pickTab(tab: MessageTab) {
  activeTab.value = tab
  setTab(tab)
  if (tab === 'raw') void ensureRaw()
  if (tab === 'analysis') void loadAnalysis()
}

async function loadAnalysis(id = detail.value?.id) {
  if (!id) return
  analysisLoading.value = true
  analysisError.value = ''
  try {
    analysis.value = await apiFetch<MessageAnalysisView>(`/api/v1/messages/${id}/analysis`)
  } catch (e) {
    analysis.value = null
    analysisError.value = errMessage(e)
  } finally {
    analysisLoading.value = false
  }
}

async function rerunAnalysis() {
  if (!detail.value) return
  rerunLoading.value = true
  analysisError.value = ''
  try {
    analysis.value = await apiFetch<MessageAnalysisView>(`/api/v1/messages/${detail.value.id}/analysis/rerun`, { method: 'POST' })
    toast.add({ title: 'Analysis re-run', color: 'success' })
  } catch (e) {
    toast.add({ title: 'Re-run failed', description: errMessage(e), color: 'error' })
  } finally {
    rerunLoading.value = false
  }
}

function openPreview(a: { filename: string; mimeType: string; url?: string; id?: string }) {
  const url = a.url ?? (a.id && detail.value ? `/api/v1/messages/${detail.value.id}/attachments/${a.id}` : '')
  if (!url) return
  preview.value = { filename: a.filename, mimeType: a.mimeType, url }
  previewOpen.value = true
}

async function copyText(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast.add({ title: `${what} copied to clipboard`, color: 'success' })
  } catch {
    toast.add({ title: 'Clipboard unavailable', color: 'error' })
  }
}

async function toggleStar() {
  if (!detail.value) return
  try {
    await msgs.toggleStar(detail.value.id)
    detail.value = { ...detail.value, starred: !detail.value.starred }
  } catch (e) {
    toast.add({ title: 'Star failed', description: errMessage(e), color: 'error' })
  }
}

async function doArchive() {
  if (!detail.value) return
  const id = detail.value.id
  try {
    const prev = await msgs.archive(id)
    if (prev !== null) {
      toast.add({
        title: 'Archived',
        color: 'success',
        timeout: 8000,
        actions: [{
          label: 'Undo',
          color: 'neutral',
          variant: 'soft',
          onClick: () => void undoArchive(id, prev),
        }],
      })
    }
    emit('archived')
  } catch (e) {
    toast.add({ title: 'Archive failed', description: errMessage(e), color: 'error' })
  }
}

async function undoArchive(id: string, prevFolderIds: string[]) {
  try {
    await msgs.restoreFolders(id, prevFolderIds)
    await refreshFolders()
    toast.add({ title: 'Restored to Inbox', color: 'info' })
  } catch (e) {
    toast.add({ title: 'Undo failed', description: errMessage(e), color: 'error' })
  }
}

// 'Move to folder' — REPLACE membership (PATCH state folderIds). Deliberately
// separate from Archive (additive) and the settings 'Add label' filters.
const moveSel = ref<string[]>([])

function targetLabel(ids: string[]): string {
  if (ids.length === 1) return moveDestinations.value.find(f => f.value === ids[0])?.label ?? ids[0]
  return `${ids.length} folders`
}

async function doMove() {
  if (!detail.value || !moveSel.value.length) return
  const id = detail.value.id
  const prev = [...detail.value.folderIds] // capture BEFORE the patch (undo contract)
  const targets = [...moveSel.value]
  try {
    await msgs.moveToFolders(id, targets)
    detail.value = { ...detail.value, folderIds: targets }
    moveSel.value = []
    toast.add({
      title: `Moved to ${targetLabel(targets)}`,
      color: 'success',
      timeout: 8000,
      actions: [{ label: 'Undo', color: 'neutral', variant: 'soft', onClick: () => void undoMove(id, prev) }],
    })
    void refreshFolders()
  } catch (e) {
    toast.add({ title: 'Move failed', description: errMessage(e), color: 'error' })
  }
}

async function undoMove(id: string, prevFolderIds: string[]) {
  try {
    await msgs.restoreFolders(id, prevFolderIds)
    await refreshFolders()
    if (detail.value?.id === id) detail.value = { ...detail.value, folderIds: prevFolderIds }
    toast.add({ title: 'Move undone', color: 'info' })
  } catch (e) {
    toast.add({ title: 'Undo failed', description: errMessage(e), color: 'error' })
  }
}

async function doDelete() {
  if (!detail.value) return
  try {
    await msgs.remove(detail.value.id)
    toast.add({ title: 'Deleted', color: 'success' })
    emit('deleted')
  } catch (e) {
    toast.add({ title: 'Delete failed', description: errMessage(e), color: 'error' })
  }
}

async function markUnread() {
  if (!detail.value) return
  await msgs.setRead(detail.value.id, false).catch(() => {})
  toast.add({ title: 'Marked unread', color: 'info' })
}
</script>

<template>
  <div class="flex flex-col h-full">
    <div v-if="loading" class="p-4 space-y-3" aria-busy="true">
      <USkeleton class="h-6 w-2/3" />
      <USkeleton class="h-4 w-1/2" />
      <USkeleton class="h-64 w-full" />
    </div>

    <UAlert
      v-else-if="loadError"
      color="error"
      variant="subtle"
      icon="i-lucide-triangle-alert"
      title="Message unavailable"
      :description="loadError"
      class="m-4"
    />

    <template v-else-if="detail">
      <div class="px-4 pt-3 pb-2 border-b border-default">
        <div class="flex items-start gap-2">
          <div class="min-w-0 flex-1">
            <h1 class="text-base font-semibold truncate">{{ detail.subject || '(no subject)' }}</h1>
            <div class="text-sm text-muted mt-0.5 truncate">
              From <span class="font-medium text-default">{{ detail.from }}</span>
            </div>
            <div class="text-xs text-dimmed mt-0.5">
              To: {{ detail.to.join(', ') || '—' }}
              <template v-if="detail.cc.length"> · Cc: {{ detail.cc.join(', ') }}</template>
            </div>
            <div class="text-xs text-dimmed mt-0.5 flex flex-wrap gap-x-3">
              <span>{{ formatFullDate(detail.receivedAt) }}</span>
              <span>{{ formatSize(detail.size) }}</span>
              <span v-if="detail.messageId" class="font-mono">{{ detail.messageId }}</span>
            </div>
          </div>
          <div class="flex items-center gap-1 shrink-0">
            <UButton
              :icon="'i-lucide-star'" size="sm"
              :color="detail.starred ? 'warning' : 'neutral'"
              :variant="detail.starred ? 'solid' : 'ghost'"
              aria-label="Star or unstar" :title="`Star (s)`"
              @click="toggleStar"
            />
            <UButton icon="i-lucide-archive" size="sm" color="neutral" variant="ghost" aria-label="Archive" title="Archive (e)" @click="doArchive" />
            <UButton icon="i-lucide-mail" size="sm" color="neutral" variant="ghost" aria-label="Mark unread" title="Mark unread (u)" @click="markUnread" />
            <UButton icon="i-lucide-git-compare" size="sm" color="neutral" variant="ghost" aria-label="Compare" title="Compare with another message" @click="compareWith" />
            <UButton icon="i-lucide-trash-2" size="sm" color="neutral" variant="ghost" aria-label="Delete" title="Delete (#)" @click="doDelete" />
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-1 mt-3">
          <button
            v-for="t in tabDefs" :key="t.id"
            class="px-3 py-1.5 text-sm rounded-md flex items-center gap-1.5 transition-colors"
            :class="activeTab === t.id ? 'bg-elevated font-medium text-default' : 'text-muted hover:bg-elevated/50'"
            @click="pickTab(t.id)"
          >
            <UIcon :name="t.icon" class="size-4" /> {{ t.label }}
          </button>
          <span class="ml-auto text-xs text-dimmed hidden sm:inline">last-used tab remembered</span>
        </div>

        <!-- 'Move to folder': REPLACE membership picker — its own row so the
             meta/tab rows never widen on small screens (harness 390px gate) -->
        <div class="flex items-center gap-1.5 mt-2 flex-wrap">
          <span class="text-xs text-dimmed flex items-center gap-1">
            <UIcon name="i-lucide-folder-input" class="size-3.5" /> Move to folder:
          </span>
          <USelectMenu
            v-model="moveSel"
            :items="moveDestinations"
            value-key="value"
            label-key="label"
            multiple
            size="xs"
            placeholder="Choose destination…"
            aria-label="Move to folder"
            class="w-44"
            data-testid="move-picker"
          />
          <UButton
            size="xs" color="primary" variant="soft"
            label="Move"
            :disabled="!moveSel.length"
            data-testid="move-apply"
            title="Move this message to the chosen folder(s) — replaces its folder membership"
            @click="doMove"
          />
        </div>
      </div>

      <div class="flex-1 overflow-y-auto p-4">
        <div v-if="activeTab === 'html'">
          <UAlert
            v-if="detail.htmlBody && !allowImages"
            color="warning"
            variant="subtle"
            icon="i-lucide-image-off"
            title="External images blocked"
            description="Tracking pixels and remote images are blocked by default."
            class="mb-3"
          >
            <template #actions>
              <UButton size="xs" variant="outline" color="warning" @click="allowImages = true">Load images</UButton>
            </template>
          </UAlert>
          <MessageHtmlPane v-if="detail.htmlBody" :html="detail.htmlBody" :allow-images="allowImages" />
          <EmptyState v-else icon="i-lucide-file-x" color="neutral" title="No HTML part" description="This message has no text/html body part." class="py-10" />
        </div>

        <div v-else-if="activeTab === 'text'">
          <div class="flex justify-end mb-2" v-if="detail.textBody">
            <UButton icon="i-lucide-copy" size="xs" color="neutral" variant="ghost" @click="copyText(detail.textBody ?? '', 'Text')">Copy</UButton>
          </div>
          <pre v-if="detail.textBody" class="whitespace-pre-wrap break-words font-mono text-sm leading-6">{{ detail.textBody }}</pre>
          <EmptyState v-else icon="i-lucide-file-x" color="neutral" title="No plain-text part" description="This message has no text/plain body part." class="py-10" />
        </div>

        <div v-else-if="activeTab === 'headers'">
          <div class="flex justify-end mb-2">
            <UButton icon="i-lucide-copy" size="xs" color="neutral" variant="ghost" :disabled="!headerRows.length" data-testid="copy-headers" @click="copyText(headersText, 'Headers')">Copy</UButton>
          </div>
          <dl v-if="headerRows.length" class="divide-y divide-default border border-default rounded-lg overflow-hidden" data-testid="headers-table">
            <div v-for="(h, i) in headerRows" :key="`${h.name}-${i}`" class="grid grid-cols-[9.5rem_1fr] sm:grid-cols-[13rem_1fr] gap-2 px-3 py-2 even:bg-elevated/40">
              <dt class="text-xs font-semibold text-dimmed break-words" data-testid="header-name">{{ headerCase(h.name) }}</dt>
              <dd class="text-xs font-mono whitespace-pre-wrap break-words leading-5">{{ h.value }}</dd>
            </div>
          </dl>
          <EmptyState v-else icon="i-lucide-file-x" color="neutral" title="No parsed headers" description="No headers were recovered from this message." class="py-10" />
        </div>

        <div v-else-if="activeTab === 'raw'">
          <div class="flex justify-end mb-2">
            <UButton icon="i-lucide-copy" size="xs" color="neutral" variant="ghost" :disabled="!raw" @click="copyText(raw, 'Raw MIME')">Copy</UButton>
          </div>
          <pre class="whitespace-pre-wrap break-words font-mono text-xs leading-5 bg-elevated/40 rounded-lg p-3 border border-default">{{ raw || 'Loading raw source…' }}</pre>
        </div>

        <!-- analysis tab (Mailpit parity): link check, HTML compat score, spam, screenshots -->
        <div v-else-if="activeTab === 'analysis'" data-testid="message-analysis">
          <div class="flex items-center justify-between gap-2 mb-3 flex-wrap">
            <div class="text-xs text-dimmed">
              Runs asynchronously on ingest; sidecar-powered checks degrade when not configured.
            </div>
            <UButton
              size="xs" variant="outline" color="neutral" icon="i-lucide-refresh-cw"
              :loading="rerunLoading" data-testid="analysis-rerun" @click="rerunAnalysis"
            >
              Re-run analysis
            </UButton>
          </div>
          <UAlert
            v-if="analysisError" color="error" variant="subtle" icon="i-lucide-triangle-alert"
            title="Analysis unavailable" :description="analysisError" class="mb-3"
          />
          <div v-if="analysisLoading && !analysis" class="text-sm text-dimmed py-6 text-center">Loading analysis…</div>
          <div v-else-if="analysis" class="space-y-5">
            <section data-testid="analysis-screenshots">
              <h3 class="text-xs font-semibold text-dimmed uppercase tracking-wide mb-2">Screenshots</h3>
              <div v-if="analysis.screenshots?.available && analysis.screenshots.shots?.length" class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <figure v-for="s in analysis.screenshots.shots" :key="s.profile" class="min-w-0">
                  <img
                    :src="`data:${s.mimeType};base64,${s.dataBase64}`"
                    :alt="`${s.profile} screenshot`" loading="lazy"
                    class="w-full rounded border border-default bg-white"
                  >
                  <figcaption class="text-xs text-dimmed mt-1">{{ s.profile }} · {{ s.width }}×{{ s.height }}</figcaption>
                </figure>
              </div>
              <UAlert
                v-else-if="analysis.screenshots && !analysis.screenshots.available"
                color="warning" variant="subtle" icon="i-lucide-image-off"
                title="Screenshot renderer unavailable"
                :description="analysis.screenshots.error || 'The Chromium sidecar did not answer.'"
              />
              <p v-else class="text-xs text-dimmed">
                {{ analysis.capabilities.screenshots ? 'No screenshots captured yet — re-run analysis.' : 'Screenshot renderer not configured — point CHROMIUM_CDP_URL at the Chromium sidecar (analysis profile).' }}
              </p>
            </section>

            <section data-testid="analysis-compat">
              <h3 class="text-xs font-semibold text-dimmed uppercase tracking-wide mb-2">HTML client compatibility</h3>
              <div v-if="analysis.compat">
                <div class="flex items-center gap-2 mb-2">
                  <span class="text-2xl font-semibold">{{ analysis.compat.score }}</span>
                  <span class="text-xs text-dimmed">/ 100</span>
                  <span class="px-2 py-0.5 rounded text-xs font-semibold border border-default">Grade {{ analysis.compat.grade }}</span>
                </div>
                <ul v-if="analysis.compat.findings.length" class="space-y-1.5">
                  <li v-for="f in analysis.compat.findings" :key="f.feature" class="text-sm">
                    <span class="font-mono text-xs">{{ f.feature }}</span>
                    <span class="text-xs uppercase text-dimmed"> · {{ f.severity }}</span>
                    <span class="text-muted"> — {{ f.note }}</span>
                  </li>
                </ul>
                <p v-else class="text-xs text-dimmed">No client-compatibility issues detected.</p>
              </div>
              <p v-else class="text-xs text-dimmed">Not scored yet — press “Re-run analysis”.</p>
            </section>

            <section data-testid="analysis-spam">
              <h3 class="text-xs font-semibold text-dimmed uppercase tracking-wide mb-2">Spam score (Rspamd)</h3>
              <div v-if="!analysis.capabilities.spam" class="text-xs text-dimmed">
                Spam scoring not configured — set RSPAMD_URL to the Rspamd sidecar (analysis profile).
              </div>
              <UAlert
                v-else-if="analysis.spam && !analysis.spam.available"
                color="warning" variant="subtle" icon="i-lucide-shield-alert"
                title="Spam scoring unavailable" :description="analysis.spam.error || 'Rspamd did not answer.'"
              />
              <div v-else-if="analysis.spam" class="text-sm space-y-2">
                <div>
                  Score <span class="font-semibold">{{ analysis.spam.score ?? '—' }}</span>
                  · action <span class="font-mono text-xs">{{ analysis.spam.action ?? '—' }}</span>
                </div>
                <ul v-if="analysis.spam.rules?.length" class="text-xs font-mono space-y-1 max-h-56 overflow-y-auto">
                  <li v-for="r in analysis.spam.rules" :key="r.name">
                    {{ r.score === null ? '' : `${r.score} ` }}{{ r.name }}<span v-if="r.description" class="text-dimmed"> — {{ r.description }}</span>
                  </li>
                </ul>
              </div>
              <p v-else class="text-xs text-dimmed">Not scored yet — press “Re-run analysis”.</p>
            </section>

            <section data-testid="analysis-links">
              <h3 class="text-xs font-semibold text-dimmed uppercase tracking-wide mb-2">Link check</h3>
              <div v-if="!analysis.linkCheckEnabled" class="text-xs text-dimmed">Link checking is disabled in instance settings.</div>
              <div v-else-if="analysis.links" class="space-y-1.5">
                <p v-if="!analysis.links.results.length" class="text-xs text-dimmed">No http(s) links found in this message.</p>
                <div v-for="l in analysis.links.results" :key="l.url" class="text-xs rounded border border-default p-2">
                  <div class="flex items-start gap-2">
                    <span
                      class="font-mono px-1.5 py-0.5 rounded shrink-0"
                      :class="l.ok ? 'bg-green-500/15 text-green-700 dark:text-green-400' : 'bg-red-500/15 text-red-700 dark:text-red-400'"
                    >{{ l.malformed ? 'malformed' : l.statusCode ?? 'ERR' }}</span>
                    <span class="break-all font-mono">{{ l.url }}</span>
                  </div>
                  <div v-if="l.redirects?.length" class="text-dimmed mt-1 break-all">→ {{ l.redirects.join(' → ') }}</div>
                  <div v-if="l.error" class="text-dimmed mt-1">{{ l.error }}</div>
                </div>
                <p v-if="analysis.links.truncated" class="text-xs text-dimmed">Only the first 20 links were checked.</p>
              </div>
              <p v-else class="text-xs text-dimmed">Not checked yet — press “Re-run analysis”.</p>
            </section>
          </div>
        </div>

        <div v-if="detail.attachments.length" class="mt-4 border-t border-default pt-3">
          <div class="flex items-center justify-between gap-2 mb-2">
            <div class="text-xs font-semibold text-dimmed uppercase tracking-wide">
              Attachments ({{ detail.attachments.length }})
            </div>
            <UButton
              :to="`/api/v1/messages/${detail.id}/attachments.zip`"
              icon="i-lucide-folder-down" size="xs" variant="subtle" color="neutral"
              label="All (.zip)" data-testid="attachments-zip"
            />
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div
              v-for="a in detail.attachments" :key="a.id"
              class="flex items-center gap-3 p-2 rounded-lg border border-default bg-elevated/30"
            >
              <img
                v-if="a.mimeType.startsWith('image/')"
                :src="`/api/v1/messages/${detail.id}/attachments/${a.id}`"
                :alt="a.filename"
                class="size-10 rounded object-cover border border-default bg-white"
              >
              <UIcon v-else name="i-lucide-paperclip" class="size-5 text-dimmed shrink-0 ml-1" />
              <div class="min-w-0 flex-1">
                <div class="text-sm truncate">{{ a.filename }}</div>
                <div class="text-xs text-dimmed">{{ a.mimeType }} · {{ formatSize(a.size) }}</div>
              </div>
              <UButton
                v-if="a.mimeType.startsWith('image/') || a.mimeType === 'application/pdf'"
                icon="i-lucide-eye" size="xs" variant="subtle" color="neutral"
                :aria-label="`Preview ${a.filename}`" :title="`Preview ${a.filename}`"
                @click="openPreview(a)"
              />
              <UButton
                :to="`/api/v1/messages/${detail.id}/attachments/${a.id}`"
                icon="i-lucide-download" size="xs" variant="subtle" color="neutral"
                :label="`Download ${a.filename}`"
              />
            </div>
          </div>
        </div>
      </div>
    </template>
  </div>

  <!-- Attachment preview: browser-native PDF viewer (iframe) + image preview -->
  <UModal v-model:open="previewOpen" :title="preview?.filename || 'Attachment preview'">
    <template #body>
      <div v-if="preview" class="min-h-[40vh]">
        <iframe
          v-if="preview.mimeType === 'application/pdf'"
          :src="preview.url" :title="`PDF preview: ${preview.filename}`"
          class="w-full h-[70vh] rounded border border-default bg-white"
        />
        <img
          v-else-if="preview.mimeType.startsWith('image/')"
          :src="preview.url" :alt="preview.filename"
          class="max-w-full max-h-[70vh] mx-auto rounded border border-default bg-white"
        >
        <p v-else class="text-sm text-dimmed">No inline preview for this attachment type.</p>
      </div>
    </template>
    <template #footer>
      <div class="flex justify-end gap-2 w-full">
        <UButton v-if="preview" :to="preview.url" icon="i-lucide-download" size="sm" variant="soft" color="neutral">Download</UButton>
        <UButton size="sm" color="neutral" variant="soft" @click="previewOpen = false">Close</UButton>
      </div>
    </template>
  </UModal>
</template>
