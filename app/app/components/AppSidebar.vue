<script setup lang="ts">
const props = defineProps<{ onNavigate?: () => void }>()

const { folder, q } = useMessages()
const { folders, counts, create, rename, remove, systemFolders, userFolders } = useFolders()
const { isAdmin, isAuthed } = useSession()
const toast = useToast()

function go(f: string) {
  folder.value = f
  q.value = ''
  void navigateTo('/inbox')
  props.onNavigate?.()
}

function goAdmin(path: string) {
  void navigateTo(path)
  props.onNavigate?.()
}

const editOpen = ref(false)
const editTarget = ref<{ id: string; name: string } | null>(null)
const editName = ref('')
const deleteTarget = ref<{ id: string; name: string } | null>(null)
const deleteOpen = ref(false)
const createOpen = ref(false)
const newName = ref('')

function startRename(id: string, name: string) {
  editTarget.value = { id, name }
  editName.value = name
  editOpen.value = true
}

async function doRename() {
  if (!editTarget.value || !editName.value.trim()) return
  try {
    await rename(editTarget.value.id, editName.value.trim())
    toast.add({ title: 'Folder renamed', color: 'success' })
    editOpen.value = false
  } catch (e) {
    toast.add({ title: 'Rename failed', description: (e as Error).message, color: 'error' })
  }
}

async function doCreate() {
  if (!newName.value.trim()) return
  try {
    await create(newName.value.trim())
    toast.add({ title: 'Folder created', color: 'success' })
    createOpen.value = false
    newName.value = ''
  } catch (e) {
    toast.add({ title: 'Create failed', description: (e as Error).message, color: 'error' })
  }
}

async function doDelete() {
  if (!deleteTarget.value) return
  try {
    await remove(deleteTarget.value.id)
    if (folder.value === deleteTarget.value.id) folder.value = 'inbox'
    toast.add({ title: 'Folder deleted', color: 'success' })
  } catch (e) {
    toast.add({ title: 'Delete failed', description: (e as Error).message, color: 'error' })
  } finally {
    deleteOpen.value = false
    deleteTarget.value = null
  }
}

const viewLabel = computed(() => {
  const f = folders.value.find(x => x.id === folder.value)
  return f ? f.name : folder.value.charAt(0).toUpperCase() + folder.value.slice(1)
})
</script>

<template>
  <nav class="flex flex-col gap-1 p-3 w-full" aria-label="Mailbox">
    <div class="text-xs font-semibold text-dimmed uppercase tracking-wider px-2 pb-1">Mailbox</div>

    <button
      v-for="f in systemFolders.filter(x => ['Inbox', 'Starred', 'Archive'].includes(x.name))"
      :key="f.id"
      class="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md text-sm transition-colors"
      :class="folder === f.name.toLowerCase() ? 'bg-elevated text-default font-medium' : 'text-muted hover:bg-elevated/60 hover:text-default'"
      @click="go(f.name.toLowerCase())"
    >
      <span class="flex items-center gap-2">
        <UIcon
          :name="f.name === 'Inbox' ? 'i-lucide-inbox' : f.name === 'Starred' ? 'i-lucide-star' : 'i-lucide-archive'"
          class="size-4"
        />
        {{ f.name }}
      </span>
      <UBadge v-if="counts[f.id] || counts[f.name.toLowerCase()]" color="neutral" variant="subtle" size="sm">
        {{ counts[f.id] || counts[f.name.toLowerCase()] }}
      </UBadge>
    </button>

    <div class="flex items-center justify-between px-2 pt-3 pb-1">
      <span class="text-xs font-semibold text-dimmed uppercase tracking-wider">Labels</span>
      <UButton icon="i-lucide-plus" size="xs" color="neutral" variant="ghost" aria-label="New folder" @click="createOpen = true" />
    </div>

    <div v-if="!userFolders.length" class="px-2.5 py-1 text-xs text-dimmed italic">
      No labels yet
    </div>
    <div
      v-for="f in userFolders" :key="f.id"
      class="group flex items-center justify-between gap-1"
    >
      <button
        class="flex-1 flex items-center gap-2 px-2.5 py-1.5 rounded-md text-sm text-left transition-colors truncate"
        :class="folder === f.id ? 'bg-elevated text-default font-medium' : 'text-muted hover:bg-elevated/60 hover:text-default'"
        @click="go(f.id)"
      >
        <UIcon name="i-lucide-tag" class="size-4 shrink-0" />
        <span class="truncate">{{ f.name }}</span>
      </button>
      <span class="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
        <UButton icon="i-lucide-pencil" size="xs" color="neutral" variant="ghost" :aria-label="`Rename ${f.name}`" @click="startRename(f.id, f.name)" />
        <UButton icon="i-lucide-trash-2" size="xs" color="neutral" variant="ghost" :aria-label="`Delete ${f.name}`" @click="deleteTarget = f; deleteOpen = true" />
      </span>
      <UBadge v-if="counts[f.id]" color="neutral" variant="subtle" size="sm" class="group-hover:hidden">
        {{ counts[f.id] }}
      </UBadge>
    </div>

    <template v-if="isAdmin">
      <div class="text-xs font-semibold text-dimmed uppercase tracking-wider px-2 pt-4 pb-1">Admin</div>
      <UButton icon="i-lucide-webhook" color="neutral" variant="ghost" size="sm" block justify label="My webhooks" class="justify-start" @click="goAdmin('/webhooks')" />
      <UButton icon="i-lucide-users" color="neutral" variant="ghost" size="sm" block justify label="Users" class="justify-start" @click="goAdmin('/admin/users')" />
      <UButton icon="i-lucide-shield" color="neutral" variant="ghost" size="sm" block justify label="Visibility rules" class="justify-start" @click="goAdmin('/admin/rules')" />
      <UButton icon="i-lucide-webhook" color="neutral" variant="ghost" size="sm" block justify label="Webhooks" class="justify-start" @click="goAdmin('/admin/webhooks')" />
      <UButton icon="i-lucide-inbox" color="neutral" variant="ghost" size="sm" block justify label="Namespaces" class="justify-start" @click="goAdmin('/admin/namespaces')" />
      <UButton icon="i-lucide-scroll-text" color="neutral" variant="ghost" size="sm" block justify label="Audit log" class="justify-start" @click="goAdmin('/admin/audit')" />
      <UButton icon="i-lucide-settings" color="neutral" variant="ghost" size="sm" block justify label="Instance settings" class="justify-start" @click="goAdmin('/admin/settings')" />
    </template>

    <div class="text-xs font-semibold text-dimmed uppercase tracking-wider px-2 pt-4 pb-1">You</div>
    <UButton
      icon="i-lucide-user-cog" color="neutral" variant="ghost" size="sm" block justify
      :label="isAuthed ? 'Settings (profile, filters, API tokens)' : 'Settings'"
      class="justify-start" @click="goAdmin('/settings')"
    />

    <div class="mt-3 pt-3 border-t border-default text-[11px] text-dimmed px-2">
      Viewing: <span class="font-medium text-muted">{{ viewLabel }}</span>
    </div>

    <!-- folder create -->
    <UModal v-model:open="createOpen" title="New label">
      <template #body>
        <UFormField label="Name">
          <UInput v-model="newName" placeholder="e.g. Newsletters" autofocus @keyup.enter="doCreate" />
        </UFormField>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2 w-full">
          <UButton color="neutral" variant="ghost" @click="createOpen = false">Cancel</UButton>
          <UButton @click="doCreate">Create</UButton>
        </div>
      </template>
    </UModal>

    <!-- folder rename -->
    <UModal v-model:open="editOpen" title="Rename label">
      <template #body>
        <UFormField label="Name">
          <UInput v-model="editName" autofocus @keyup.enter="doRename" />
        </UFormField>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2 w-full">
          <UButton color="neutral" variant="ghost" @click="editOpen = false">Cancel</UButton>
          <UButton @click="doRename">Save</UButton>
        </div>
      </template>
    </UModal>

    <!-- folder delete -->
    <UModal v-model:open="deleteOpen" title="Delete label">
      <template #body>
        <p class="text-sm">
          Delete <span class="font-medium">{{ deleteTarget?.name }}</span>?
          Messages are kept — only the label assignment is removed.
        </p>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2 w-full">
          <UButton color="neutral" variant="ghost" @click="deleteOpen = false">Cancel</UButton>
          <UButton color="error" @click="doDelete">Delete</UButton>
        </div>
      </template>
    </UModal>
  </nav>
</template>
