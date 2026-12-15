<script setup lang="ts">
definePageMeta({ layout: 'auth' })

const { load: reloadSession } = useSession()
const toast = useToast()

const email = ref('')
const name = ref('')
const password = ref('')
const confirm = ref('')
const busy = ref(false)
const error = ref('')

async function submit() {
  error.value = ''
  if (password.value.length < 8) { error.value = 'Password must be at least 8 characters'; return }
  if (password.value !== confirm.value) { error.value = 'Passwords do not match'; return }
  busy.value = true
  try {
    await $fetch('/api/v1/setup/create-admin', {
      method: 'POST',
      body: { email: email.value, password: password.value, name: name.value || undefined },
    })
    await reloadSession(true)
    toast.add({ title: 'Admin created — welcome to MailCollect', color: 'success' })
    await navigateTo('/inbox')
  } catch (e) {
    const data = (e as { data?: { error?: { message?: string } } }).data
    error.value = data?.error?.message ?? (e as Error).message
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <UCard>
    <div class="flex items-center gap-2 mb-1">
      <UIcon name="i-lucide-wand-sparkles" class="size-5 text-primary" />
      <h1 class="text-lg font-semibold">First-run setup</h1>
    </div>
    <p class="text-sm text-muted mb-4">
      No administrator exists yet. Create the first admin account to finish setup.
      This wizard is disabled permanently once an admin exists.
    </p>

    <form class="space-y-3" @submit.prevent="submit">
      <UFormField label="Admin email">
        <UInput v-model="email" type="email" required class="w-full" placeholder="admin@yourteam.dev" />
      </UFormField>
      <UFormField label="Display name (optional)">
        <UInput v-model="name" class="w-full" placeholder="Ada Root" />
      </UFormField>
      <UFormField label="Password">
        <UInput v-model="password" type="password" required class="w-full" autocomplete="new-password" />
      </UFormField>
      <UFormField label="Confirm password">
        <UInput v-model="confirm" type="password" required class="w-full" autocomplete="new-password" />
      </UFormField>

      <UAlert v-if="error" color="error" variant="subtle" icon="i-lucide-circle-x" :title="error" />

      <UButton type="submit" block :loading="busy" label="Create admin & finish setup" />
    </form>
  </UCard>
</template>
