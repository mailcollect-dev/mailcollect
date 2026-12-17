<script setup lang="ts">
import type { MockUserRef } from '#shared/types'

const toast = useToast()
const users = ref<MockUserRef[]>([])
const loading = ref(true)
const error = ref('')

async function load() {
  loading.value = true
  error.value = ''
  try {
    users.value = asItems<MockUserRef>(await apiFetch('/api/v1/admin/users'))
  } catch (e) {
    error.value = errMessage(e)
  } finally {
    loading.value = false
  }
}
onMounted(load)

// create
const createOpen = ref(false)
const cForm = reactive({ email: '', name: '', password: '', role: 'user' as 'admin' | 'user' })
const cError = ref('')
async function doCreate() {
  cError.value = ''
  try {
    await apiFetch('/api/v1/admin/users', {
      method: 'POST',
      body: { email: cForm.email, password: cForm.password, name: cForm.name || undefined, role: cForm.role },
    })
    toast.add({ title: `User ${cForm.email} created`, color: 'success' })
    createOpen.value = false
    Object.assign(cForm, { email: '', name: '', password: '', role: 'user' })
    await load()
  } catch (e) {
    cError.value = errMessage(e)
  }
}

// edit
const editOpen = ref(false)
const eTarget = ref<MockUserRef | null>(null)
const eForm = reactive({ name: '', role: 'user' as 'admin' | 'user', enabled: true, password: '' })
const eError = ref('')
function startEdit(u: MockUserRef) {
  eTarget.value = u
  Object.assign(eForm, { name: u.name ?? '', role: u.role, enabled: u.enabled, password: '' })
  eError.value = ''
  editOpen.value = true
}
async function doEdit() {
  if (!eTarget.value) return
  eError.value = ''
  try {
    await apiFetch(`/api/v1/admin/users/${eTarget.value.id}`, {
      method: 'PATCH',
      body: {
        name: eForm.name || null,
        role: eForm.role,
        enabled: eForm.enabled,
        ...(eForm.password ? { password: eForm.password } : {}),
      },
    })
    toast.add({ title: 'User updated', color: 'success' })
    editOpen.value = false
    await load()
  } catch (e) {
    eError.value = errMessage(e)
  }
}

// delete
const delOpen = ref(false)
const delTarget = ref<MockUserRef | null>(null)
const delError = ref('')
async function doDelete() {
  if (!delTarget.value) return
  delError.value = ''
  try {
    await apiFetch(`/api/v1/admin/users/${delTarget.value.id}`, { method: 'DELETE' })
    toast.add({ title: 'User deleted', color: 'success' })
    delOpen.value = false
    await load()
  } catch (e) {
    delError.value = errMessage(e)
  }
}
</script>

<template>
  <div class="max-w-4xl mx-auto p-4 pb-16">
    <div class="flex items-center justify-between mb-4">
      <h1 class="text-xl font-semibold">Users</h1>
      <UButton icon="i-lucide-user-plus" label="Create user" @click="createOpen = true" />
    </div>

    <UAlert v-if="error" color="error" variant="subtle" icon="i-lucide-triangle-alert" title="Could not load users" :description="error" class="mb-3" />

    <div v-if="loading" class="space-y-2">
      <USkeleton v-for="i in 4" :key="i" class="h-14 w-full rounded-lg" />
    </div>

    <div v-else class="space-y-2">
      <UCard v-for="u in users" :key="u.id">
        <div class="flex flex-wrap items-center gap-3">
          <UAvatar :name="u.name ?? u.email" size="md" />
          <div class="min-w-0 flex-1">
            <div class="font-medium truncate">{{ u.name ?? '—' }}</div>
            <div class="text-sm text-muted truncate">{{ u.email }}</div>
          </div>
          <div class="flex items-center gap-2">
            <UBadge :color="u.role === 'admin' ? 'primary' : 'neutral'" variant="subtle">{{ u.role }}</UBadge>
            <UBadge :color="u.enabled ? 'success' : 'error'" variant="subtle">{{ u.enabled ? 'enabled' : 'disabled' }}</UBadge>
            <UButton size="xs" variant="ghost" color="neutral" icon="i-lucide-pencil" aria-label="Edit user" @click="startEdit(u)" />
            <UButton size="xs" variant="ghost" color="error" icon="i-lucide-trash-2" aria-label="Delete user" @click="delTarget = u; delOpen = true" />
          </div>
        </div>
      </UCard>
    </div>

    <UModal v-model:open="createOpen" title="Create user">
      <template #body>
        <div class="space-y-3">
          <UAlert v-if="cError" color="error" variant="subtle" :title="cError" />
          <UFormField label="Email"><UInput v-model="cForm.email" type="email" class="w-full" /></UFormField>
          <UFormField label="Name"><UInput v-model="cForm.name" class="w-full" /></UFormField>
          <UFormField label="Password (min 8 chars)"><UInput v-model="cForm.password" type="password" class="w-full" /></UFormField>
          <UFormField label="Role">
            <USelect v-model="cForm.role" :items="[{ value: 'user', label: 'user' }, { value: 'admin', label: 'admin' }]" value-key="value" label-key="label" class="w-full" />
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

    <UModal v-model:open="editOpen" :title="`Edit ${eTarget?.email ?? ''}`">
      <template #body>
        <div class="space-y-3">
          <UAlert v-if="eError" color="error" variant="subtle" :title="eError" />
          <UFormField label="Name"><UInput v-model="eForm.name" class="w-full" /></UFormField>
          <UFormField label="Role">
            <USelect v-model="eForm.role" :items="[{ value: 'user', label: 'user' }, { value: 'admin', label: 'admin' }]" value-key="value" label-key="label" class="w-full" />
          </UFormField>
          <UFormField label="New password (leave blank to keep)">
            <UInput v-model="eForm.password" type="password" class="w-full" />
          </UFormField>
          <div class="flex items-center gap-2">
            <USwitch v-model="eForm.enabled" />
            <span class="text-sm">Account enabled</span>
          </div>
        </div>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2 w-full">
          <UButton color="neutral" variant="ghost" label="Cancel" @click="editOpen = false" />
          <UButton label="Save" @click="doEdit" />
        </div>
      </template>
    </UModal>

    <UModal v-model:open="delOpen" title="Delete user">
      <template #body>
        <UAlert v-if="delError" color="error" variant="subtle" :title="delError" class="mb-2" />
        <p class="text-sm">Remove <span class="font-medium">{{ delTarget?.email }}</span>? Their filters and group memberships are removed; messages are untouched.</p>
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
