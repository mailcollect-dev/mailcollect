<script setup lang="ts">
definePageMeta({ layout: 'auth' })

import { safeNextPath } from '#shared/utils/next'

const { login } = useSession()
// L2: quick-fill + anonymous link are mock-instance affordances.
const proxyMode = useState<boolean>('proxy-mode', () => false)
const route = useRoute()
const toast = useToast()

const email = ref('')
const password = ref('')
const busy = ref(false)
const error = ref('')

async function submit() {
  busy.value = true
  error.value = ''
  try {
    const user = await login(email.value, password.value)
    toast.add({ title: `Signed in as ${user.email}`, color: 'success' })
    // nits N1: ?next= round-trips through any recovery path (safe: same-site
    // absolute paths only).
    const next = safeNextPath(route.query.next) ?? '/inbox'
    await navigateTo(next)
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}

const demos = [
  { label: 'Admin', email: 'admin@mailcollect.dev', password: 'admin1234' },
  { label: 'Alice (user)', email: 'alice@acme.dev', password: 'user1234' },
  { label: 'Bob (user)', email: 'bob@acme.dev', password: 'user1234' },
]
</script>

<template>
  <UCard>
    <h1 class="text-lg font-semibold mb-1">Sign in</h1>
    <p class="text-sm text-muted mb-4">
      Accounts are created by administrators — there is no self-signup.
    </p>

    <form class="space-y-3" @submit.prevent="submit">
      <UFormField label="Email">
        <UInput v-model="email" type="email" autocomplete="username" placeholder="you@team.dev" required class="w-full" />
      </UFormField>
      <UFormField label="Password">
        <UInput v-model="password" type="password" autocomplete="current-password" required class="w-full" />
      </UFormField>

      <UAlert v-if="error" color="error" variant="subtle" icon="i-lucide-circle-x" :title="error" />

      <UButton type="submit" block :loading="busy" label="Sign in" />
    </form>

    <!-- L2: demo quick-fill credentials exist only in the mock instance; in
         proxy mode they would fail against the real backend, so hide them. -->
    <div v-if="!proxyMode" class="mt-4 pt-4 border-t border-default">
      <div class="text-xs text-dimmed mb-2">Demo instance quick-fill:</div>
      <div class="flex flex-wrap gap-2">
        <UButton
          v-for="d in demos" :key="d.email"
          size="xs" variant="outline" color="neutral" :label="d.label"
          @click="email = d.email; password = d.password"
        />
      </div>
      <NuxtLink to="/inbox" class="block text-sm text-primary mt-4 hover:underline">
        Continue as anonymous →
      </NuxtLink>
    </div>
  </UCard>
</template>
