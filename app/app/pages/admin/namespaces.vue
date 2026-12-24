<script setup lang="ts">
// Admin → Namespaces (post-v1 "Multiple Inboxes / Namespaces"): manage
// recipient-domain routed namespaces and their non-admin membership.
import type { NamespaceListResponse, NamespaceView } from '@mailcollect/shared'
import type { MockUserRef } from '#shared/types'

const toast = useToast()
const items = ref<NamespaceView[]>([])
const users = ref<MockUserRef[]>([])
const loading = ref(true)
const error = ref('')

async function load() {
  loading.value = true
  error.value = ''
  try {
    const [ns, u] = await Promise.all([
      apiFetch<NamespaceListResponse>('/api/v1/admin/namespaces'),
      apiFetch('/api/v1/admin/users'),
    ])
    items.value = ns.items ?? []
    users.value = asItems<MockUserRef>(u)
  } catch (e) {
    error.value = errMessage(e)
  } finally {
    loading.value = false
  }
}
onMounted(load)

const createOpen = ref(false)
const cForm = reactive({ slug: '', name: '', domains: '' })
const cError = ref('')
function domainList(): string[] {
  return cForm.domains.split(/[,\s]+/).map(d => d.trim().toLowerCase()).filter(Boolean)
}
async function doCreate() {
  cError.value = ''
  if (!/^[a-z0-9][a-z0-9-]{1,31}$/.test(cForm.slug)) { cError.value = 'Slug must be 2–32 chars: a-z, 0-9, hyphen'; return }
  if (!cForm.name.trim()) { cError.value = 'Name is required'; return }
  try {
    await apiFetch('/api/v1/admin/namespaces', {
      method: 'POST',
      body: { slug: cForm.slug, name: cForm.name.trim(), recipientDomains: domainList() },
    })
    toast.add({ title: 'Namespace created', color: 'success' })
    createOpen.value = false
    cForm.slug = ''; cForm.name = ''; cForm.domains = ''
    await load()
  } catch (e) {
    cError.value = errMessage(e)
  }
}

const editOpen = ref(false)
const editTarget = ref<NamespaceView | null>(null)
const eForm = reactive({ name: '', domains: '' })
const eError = ref('')
function startEdit(ns: NamespaceView) {
  editTarget.value = ns
  eForm.name = ns.name
  eForm.domains = ns.recipientDomains.join(', ')
  eError.value = ''
  editOpen.value = true
}
async function doEdit() {
  if (!editTarget.value) return
  eError.value = ''
  try {
    await apiFetch(`/api/v1/admin/namespaces/${editTarget.value.id}`, {
      method: 'PATCH',
      body: {
        name: eForm.name.trim(),
        recipientDomains: eForm.domains.split(/[,\s]+/).map(d => d.trim().toLowerCase()).filter(Boolean),
      },
    })
    toast.add({ title: 'Namespace updated', color: 'success' })
    editOpen.value = false
    await load()
  } catch (e) {
    eError.value = errMessage(e)
  }
}

const membersOpen = ref(false)
const membersTarget = ref<NamespaceView | null>(null)
const memberIds = ref<string[]>([])
async function startMembers(ns: NamespaceView) {
  membersTarget.value = ns
  try {
    const res = await apiFetch<{ userIds: string[] }>(`/api/v1/admin/namespaces/${ns.id}/members`)
    memberIds.value = res.userIds ?? []
  } catch {
    memberIds.value = []
  }
  membersOpen.value = true
}
function toggleMember(id: string) {
  memberIds.value = memberIds.value.includes(id) ? memberIds.value.filter(x => x !== id) : [...memberIds.value, id]
}
async function saveMembers() {
  if (!membersTarget.value) return
  try {
    await apiFetch(`/api/v1/admin/namespaces/${membersTarget.value.id}/members`, {
      method: 'POST',
      body: { userIds: memberIds.value },
    })
    toast.add({ title: 'Members updated', color: 'success' })
    membersOpen.value = false
  } catch (e) {
    toast.add({ title: 'Could not update members', description: errMessage(e), color: 'error' })
  }
}

const delTarget = ref<NamespaceView | null>(null)
const delOpen = ref(false)
async function doDelete() {
  if (!delTarget.value) return
  try {
    await apiFetch(`/api/v1/admin/namespaces/${delTarget.value.id}`, { method: 'DELETE' })
    toast.add({ title: 'Namespace deleted', color: 'success' })
    delOpen.value = false
    await load()
  } catch (e) {
    toast.add({ title: 'Delete failed', description: errMessage(e), color: 'error' })
  }
}
</script>

<template>
  <div class="mx-auto max-w-5xl p-4 md:p-6 space-y-4">
    <div class="flex items-center justify-between gap-2">
      <div>
        <h1 class="text-xl font-semibold">Namespaces</h1>
        <p class="text-sm text-muted">Separate inboxes with their own messages, rules and webhooks. Recipients at a namespace's domains route there.</p>
      </div>
      <UButton icon="i-lucide-plus" label="New namespace" @click="createOpen = true; cError = ''" />
    </div>

    <p v-if="error" class="text-sm text-error">{{ error }}</p>
    <div v-if="loading" class="text-sm text-muted">Loading…</div>
    <UCard v-else-if="items.length === 0" class="text-center text-sm text-muted py-8">No namespaces.</UCard>
    <UCard v-for="ns in items" :key="ns.id">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div class="font-medium flex items-center gap-2">
            {{ ns.name }}
            <span class="font-mono text-xs text-muted">{{ ns.slug }}</span>
            <UBadge v-if="ns.isDefault" size="xs" color="neutral" label="default" />
          </div>
          <div class="text-xs text-muted mt-1">
            <span v-if="ns.recipientDomains.length">Domains: {{ ns.recipientDomains.join(', ') }}</span>
            <span v-else>No recipient domains — unmatched mail lands in the default namespace.</span>
          </div>
        </div>
        <div class="flex items-center gap-1">
          <UButton size="xs" variant="outline" color="neutral" label="Members" @click="startMembers(ns)" />
          <UButton size="xs" variant="outline" color="neutral" icon="i-lucide-pencil" aria-label="Edit namespace" @click="startEdit(ns)" />
          <UButton
            v-if="!ns.isDefault"
            size="xs" variant="ghost" color="error" icon="i-lucide-trash-2" aria-label="Delete namespace"
            @click="delTarget = ns; delOpen = true"
          />
        </div>
      </div>
    </UCard>

    <!-- create -->
    <UModal v-model:open="createOpen" title="New namespace">
      <template #body>
        <div class="space-y-3">
          <UFormField label="Slug (used in X-MailCollect-Namespace and --namespace)">
            <UInput v-model="cForm.slug" placeholder="acme" class="w-full" />
          </UFormField>
          <UFormField label="Name">
            <UInput v-model="cForm.name" placeholder="Acme Corp" class="w-full" />
          </UFormField>
          <UFormField label="Recipient domains (comma separated)">
            <UInput v-model="cForm.domains" placeholder="acme.test, mail.acme.test" class="w-full" />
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

    <!-- edit -->
    <UModal v-model:open="editOpen" :title="`Edit ${editTarget?.slug ?? ''}`">
      <template #body>
        <div class="space-y-3">
          <UFormField label="Name">
            <UInput v-model="eForm.name" class="w-full" />
          </UFormField>
          <UFormField label="Recipient domains (comma separated)">
            <UInput v-model="eForm.domains" class="w-full" />
          </UFormField>
          <p v-if="eError" class="text-sm text-error">{{ eError }}</p>
        </div>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2">
          <UButton color="neutral" variant="ghost" label="Cancel" @click="editOpen = false" />
          <UButton label="Save" @click="doEdit" />
        </div>
      </template>
    </UModal>

    <!-- members -->
    <UModal v-model:open="membersOpen" :title="`Members of ${membersTarget?.name ?? ''}`">
      <template #body>
        <p class="text-xs text-muted mb-2">
          Non-admin identities listed here can switch to this namespace. Admins always have access.
        </p>
        <div class="max-h-64 overflow-auto space-y-2">
          <label v-for="u in users.filter(x => x.role !== 'admin')" :key="u.id" class="flex items-center gap-2 text-sm cursor-pointer">
            <input type="checkbox" :checked="memberIds.includes(u.id)" @change="toggleMember(u.id)">
            <span>{{ u.email }}</span>
            <span class="text-xs text-muted">{{ u.name ?? '' }}</span>
          </label>
        </div>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2">
          <UButton color="neutral" variant="ghost" label="Cancel" @click="membersOpen = false" />
          <UButton label="Save members" @click="saveMembers" />
        </div>
      </template>
    </UModal>

    <!-- delete -->
    <UModal v-model:open="delOpen" :title="`Delete ${delTarget?.slug ?? ''}`">
      <template #body>
        <p class="text-sm">Delete this namespace and its rules/webhooks? Messages in it must be purged first; this cannot be undone.</p>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2">
          <UButton color="neutral" variant="ghost" label="Cancel" @click="delOpen = false" />
          <UButton color="error" label="Delete namespace" @click="doDelete" />
        </div>
      </template>
    </UModal>
  </div>
</template>
