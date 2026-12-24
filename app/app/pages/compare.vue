<script setup lang="ts">
// Email diff / compare page (post-v1): pick two messages and inspect header +
// body differences. Reached from MessageView's compare button (/compare?a=<id>)
// or from the sidebar link.
import type { MessageDetail, ListResult } from '@mailcollect/shared'
import { diffLines, diffStats, diffWords, type DiffOp } from '#shared/utils/diff'

definePageMeta({ middleware: [] })
useHead({ title: 'Compare messages — MailCollect' })

const route = useRoute()
const router = useRouter()
const toast = useToast()

const options = ref<Array<{ value: string; label: string }>>([])
const leftId = ref<string>(typeof route.query.a === 'string' ? route.query.a : '')
const rightId = ref<string>(typeof route.query.b === 'string' ? route.query.b : '')
const left = ref<MessageDetail | null>(null)
const right = ref<MessageDetail | null>(null)
const loading = ref(false)
const error = ref('')

async function loadOptions() {
  try {
    const res = await apiFetch<ListResult>('/api/v1/messages', { query: { limit: 50 } })
    options.value = res.items.map(m => ({
      value: m.id,
      label: `${m.subject || '(no subject)'} — ${m.from}`,
    }))
  } catch {
    options.value = []
  }
}

async function loadOne(id: string): Promise<MessageDetail | null> {
  if (!id) return null
  try {
    return await apiFetch<MessageDetail>(`/api/v1/messages/${encodeURIComponent(id)}`)
  } catch (e) {
    error.value = errMessage(e)
    return null
  }
}

async function load() {
  error.value = ''
  loading.value = true
  try {
    left.value = await loadOne(leftId.value)
    right.value = await loadOne(rightId.value)
  } finally {
    loading.value = false
  }
}

function applyQuery() {
  void router.replace({ query: { ...(leftId.value ? { a: leftId.value } : {}), ...(rightId.value ? { b: rightId.value } : {}) } })
  void load()
}

const leftText = computed(() => left.value?.textBody ?? left.value?.snippet ?? '')
const rightText = computed(() => right.value?.textBody ?? right.value?.snippet ?? '')
const bodyOps = computed<DiffOp[]>(() => (left.value && right.value ? diffLines(leftText.value, rightText.value) : []))
const stats = computed(() => diffStats(bodyOps.value))

function headerPairs(a: MessageDetail | null, b: MessageDetail | null) {
  const rows: string[] = ['from', 'to', 'subject', 'receivedAt', 'messageId']
  return rows.map(key => {
    const va = a ? JSON.stringify((a as unknown as Record<string, unknown>)[key] ?? '') : ''
    const vb = b ? JSON.stringify((b as unknown as Record<string, unknown>)[key] ?? '') : ''
    const ops = diffWords(va.replace(/^"|"$/g, ''), vb.replace(/^"|"$/g, ''))
    return { key, ops, changed: va !== vb }
  })
}
const headerRows = computed(() => headerPairs(left.value, right.value))

onMounted(async () => {
  await loadOptions()
  await load()
})
</script>

<template>
  <div class="mx-auto max-w-6xl p-4 md:p-6 space-y-4">
    <div class="flex items-center justify-between gap-2">
      <div>
        <h1 class="text-xl font-semibold">Compare messages</h1>
        <p class="text-sm text-muted">Side-by-side headers and a line diff of the plain-text bodies.</p>
      </div>
      <UButton icon="i-lucide-arrow-left" color="neutral" variant="ghost" label="Back to inbox" to="/inbox" />
    </div>

    <UCard>
      <div class="grid gap-3 sm:grid-cols-2">
        <UFormField label="Message A">
          <USelect v-model="leftId" :items="options" value-key="value" placeholder="Pick a message" class="w-full" />
        </UFormField>
        <UFormField label="Message B">
          <USelect v-model="rightId" :items="options" value-key="value" placeholder="Pick a message" class="w-full" />
        </UFormField>
      </div>
      <div class="mt-3 flex items-center gap-2">
        <UButton label="Compare" icon="i-lucide-git-compare" :loading="loading" :disabled="!leftId || !rightId" @click="applyQuery" />
        <span v-if="left && right" class="text-xs text-muted">
          +{{ stats.added }} added · −{{ stats.removed }} removed · {{ stats.same }} unchanged lines
        </span>
      </div>
      <p v-if="error" class="text-sm text-error mt-2">{{ error }}</p>
      <p v-if="leftId && rightId && leftId === rightId" class="text-xs text-warning mt-2">Both sides point to the same message.</p>
    </UCard>

    <template v-if="left && right">
      <UCard>
        <template #header><span class="text-sm font-medium">Headers</span></template>
        <table class="w-full text-sm" data-testid="compare-headers">
          <thead>
            <tr class="text-left text-muted">
              <th class="py-1 w-28">Field</th>
              <th class="py-1">Message A</th>
              <th class="py-1">Message B</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in headerRows" :key="row.key" class="border-t border-default align-top">
              <td class="py-1 font-mono text-xs text-muted">{{ row.key }}</td>
              <td class="py-1">
                <template v-for="(op, i) in row.ops" :key="i">
                  <span v-if="op.type !== 'add'" :class="op.type === 'del' ? 'bg-error/20 line-through' : ''">{{ op.text }}{{ ' ' }}</span>
                </template>
              </td>
              <td class="py-1">
                <template v-for="(op, i) in row.ops" :key="i">
                  <span v-if="op.type !== 'del'" :class="op.type === 'add' ? 'bg-success/20' : ''">{{ op.text }}{{ ' ' }}</span>
                </template>
              </td>
            </tr>
          </tbody>
        </table>
      </UCard>

      <UCard>
        <template #header>
          <div class="flex items-center justify-between">
            <span class="text-sm font-medium">Body diff (lines)</span>
            <span class="text-xs text-muted">− removed from A · + added in B</span>
          </div>
        </template>
        <div class="overflow-auto max-h-[60vh]" data-testid="compare-body">
          <template v-if="bodyOps.length === 0">
            <p class="text-sm text-muted">Both message bodies are empty.</p>
          </template>
          <table v-else class="w-full text-xs font-mono leading-6">
            <tbody>
              <tr v-for="(op, i) in bodyOps" :key="i" :class="op.type === 'add' ? 'bg-success/10' : op.type === 'del' ? 'bg-error/10' : ''">
                <td class="w-6 select-none text-muted">{{ op.type === 'add' ? '+' : op.type === 'del' ? '−' : ' ' }}</td>
                <td class="whitespace-pre-wrap break-words">{{ op.text || '\u00a0' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </UCard>
    </template>
  </div>
</template>
