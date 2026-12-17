<script setup lang="ts">
import type { AdminGroup, MockUserRef } from '#shared/types'

const toast = useToast()
const groups = ref<AdminGroup[]>([])
const users = ref<MockUserRef[]>([])
const loading = ref(true)
const error = ref('')

const userItems = computed(() =>
  users.value.filter(u => u.enabled).map(u => ({ value: u.id, label: `${u.name ?? u.email} <${u.email}>` })))

async function load() {
  loading.value = true
  error.value = ''
  try {
    const [g, u] = await Promise.all([
      apiFetch('/api/v1/admin/groups'),
      apiFetch('/api/v1/admin/users'),
    ])
    groups.value = asItems<AdminGroup>(g)
    users.value = asItems<MockUserRef>(u)
  } catch (e) {
    error.value = errMessage(e)
  } finally {
    loading.value = false
  }
}
onMounted(load)

function memberNames(g: AdminGroup) {
  return g.memberIds
    .map(id => users.value.find(u => u.id === id)?.email ?? id)
    .join(', ') || 'no members'
}

const createOpen = ref(false)
const cForm = reactive({ name: '', memberIds: [] as string[] })
const cError = ref('')
async function doCreate() {
  cError.value = ''
  try {
    await apiFetch('/api/v1/admin/groups', { method: 'POST', body: cForm })
    toast.add({ title: 'Group created', color: 'success' })
    createOpen.value = false
    Object.assign(cForm, { name: '', memberIds: [] })
    await load()
  } catch (e) { cError.value = errMessage(e) }
}

const editOpen = ref(false)
const eTarget = ref<AdminGroup | null>(null)
const eForm = reactive({ name: '', memberIds: [] as string[] })
const eError = ref('')
function startEdit(g: AdminGroup) {
  eTarget.value = g
  Object.assign(eForm, { name: g.name, memberIds: [...g.memberIds] })
  eError.value = ''
  editOpen.value = true
}
async function doEdit() {
  if (!eTarget.value) return
  eError.value = ''
  try {
    await apiFetch(`/api/v1/admin/groups/${eTarget.value.id}`, { method: 'PATCH', body: eForm })
    toast.add({ title: 'Group updated', color: 'success' })
    editOpen.value = false
    await load()
  } catch (e) { eError.value = errMessage(e) }
}

const delTarget = ref<AdminGroup | null>(null)
const delOpen = ref(false)
async function doDelete() {
  if (!delTarget.value) return
  try {
    await apiFetch(`/api/v1/admin/groups/${delTarget.value.id}`, { method: 'DELETE' })
    toast.add({ title: 'Group deleted — rules targeting it were updated', color: 'success' })
    delOpen.value = false
    await load()
  } catch (e) { toast.add({ title: 'Delete failed', description: errMessage(e), color: 'error' }) }
}
</script>

<template>
  <div class="max-w-4xl mx-auto p-4 pb-16">
    <div class="flex items-center justify-between mb-4">
      <h1 class="text-xl font-semibold">Groups</h1>
      <UButton icon="i-lucide-user-round-plus" label="Create group" @click="createOpen = true" />
    </div>
    <p class="text-sm text-muted mb-4">Groups are visibility-rule targets: one rule can address a whole team.</p>

    <UAlert v-if="error" color="error" variant="subtle" icon="i-lucide-triangle-alert" title="Could not load groups" :description="error" class="mb-3" />
    <div v-if="loading" class="space-y-2"><USkeleton v-for="i in 3" :key="i" class="h-20 w-full rounded-lg" /></div>
    <EmptyState v-else-if="!groups.length" icon="i-lucide-users" color="neutral" title="No groups" description="Create a group to target visibility rules at a team." />

    <div v-else class="space-y-2">
      <UCard v-for="g in groups" :key="g.id">
        <div class="flex flex-wrap items-center gap-3">
          <UIcon name="i-lucide-users" class="size-5 text-dimmed" />
          <div class="min-w-0 flex-1">
            <div class="font-medium">{{ g.name }}</div>
            <div class="text-xs text-muted">{{ memberNames(g) }}</div>
          </div>
          <UButton size="xs" variant="ghost" color="neutral" icon="i-lucide-pencil" aria-label="Edit group" @click="startEdit(g)" />
          <UButton size="xs" variant="ghost" color="error" icon="i-lucide-trash-2" aria-label="Delete group" @click="delTarget = g; delOpen = true" />
        </div>
      </UCard>
    </div>

    <UModal v-model:open="createOpen" title="Create group">
      <template #body>
        <div class="space-y-3">
          <UAlert v-if="cError" color="error" variant="subtle" :title="cError" />
          <UFormField label="Name"><UInput v-model="cForm.name" class="w-full" /></UFormField>
          <UFormField label="Members">
            <USelectMenu v-model="cForm.memberIds" id="grp-create-members" :items="userItems" value-key="value" label-key="label" multiple placeholder="Select members…" class="w-full" />
          </UFormField>
        </div>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2 w-full">
          <UButton color="neutral" variant="ghost" label="Cancel" @click="createOpen = false" />
          <UButton label="Create" @click="doCreate" />
        </div>
      </template>
    </UModal>

    <UModal v-model:open="editOpen" :title="`Edit group: ${eTarget?.name ?? ''}`">
      <template #body>
        <div class="space-y-3">
          <UAlert v-if="eError" color="error" variant="subtle" :title="eError" />
          <UFormField label="Name"><UInput v-model="eForm.name" class="w-full" /></UFormField>
          <UFormField label="Members">
            <USelectMenu v-model="eForm.memberIds" id="grp-edit-members" :items="userItems" value-key="value" label-key="label" multiple class="w-full" />
          </UFormField>
        </div>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2 w-full">
          <UButton color="neutral" variant="ghost" label="Cancel" @click="editOpen = false" />
          <UButton label="Save" @click="doEdit" />
        </div>
      </template>
    </UModal>

    <UModal v-model:open="delOpen" title="Delete group">
      <template #body>
        <p class="text-sm">Delete <span class="font-medium">{{ delTarget?.name }}</span>? Visibility rules that only targeted this group will be removed.</p>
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
