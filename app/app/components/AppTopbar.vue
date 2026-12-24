<script setup lang="ts">
const emit = defineEmits<{ (e: 'openMenu'): void }>()

const { user, logout } = useSession()
const { prefs, patch } = usePrefs()
const { q } = useMessages()
const mode = useLiveMode()
const { active: activeNs, items: nsItems, load: loadNamespaces, setActive: setActiveNs } = useNamespaces()
const nsOptions = computed(() => nsItems.value.map(n => ({ value: n.slug, label: n.name })))
onMounted(() => { void loadNamespaces() })
function onNsChange(value: string | undefined) {
  const slug = value || 'default'
  if (slug === activeNs.value) return
  setActiveNs(slug)
  if (import.meta.client) window.location.reload()
}
// L2: /ingest/simulate exists only in the mock instance
const proxyMode = useState<boolean>('proxy-mode', () => false)
const toast = useToast()

const searchInput = ref(q.value)
let debounce: ReturnType<typeof setTimeout> | null = null
watch(searchInput, (v) => {
  if (debounce) clearTimeout(debounce)
  debounce = setTimeout(() => { q.value = v.trim() }, 300)
})
// keep in sync when other views clear the query
watch(q, (v) => { if (v !== searchInput.value) searchInput.value = v })

async function doLogout() {
  await logout()
  toast.add({ title: 'Signed out', color: 'info' })
  await navigateTo('/login')
}

async function simulate() {
  try {
    const msg = await apiFetch<{ subject: string }>('/api/v1/ingest/simulate', { method: 'POST' })
    toast.add({ title: 'Simulated arrival', description: msg.subject, color: 'success' })
  } catch (e) {
    toast.add({ title: 'Simulate failed', description: errMessage(e), color: 'error' })
  }
}

const userItems = computed(() => [[
  { label: user.value?.email ?? '', disabled: true },
  { label: 'Settings', icon: 'i-lucide-settings', onSelect: () => navigateTo('/settings') },
  { label: 'Sign out', icon: 'i-lucide-log-out', onSelect: () => void doLogout() },
]])

// color-mode switch (Nuxt UI v3 has no UColorMode* components; the module
// provides useColorMode from @nuxtjs/color-mode). Icons/labels follow the
// CHOSEN preference (prefs.theme), not the resolved colorMode.value: with
// preference 'system' the resolved value is light|dark, so keying the icon off
// it made auto look identical to explicit light/dark. Auto gets its own
// sun-moon icon; the tooltip names the live system mode.
const { systemTheme } = useSystemTheme()
const themeIcon = computed(() =>
  prefs.value.theme === 'system'
    ? 'i-lucide-sun-moon'
    : prefs.value.theme === 'dark' ? 'i-lucide-moon' : 'i-lucide-sun')
const themeLabel = computed(() =>
  prefs.value.theme === 'system'
    ? 'Auto'
    : prefs.value.theme === 'dark' ? 'Dark' : 'Light')
const themeTooltip = computed(() =>
  prefs.value.theme === 'system'
    ? `Auto — follows system (${systemTheme.value})`
    : `${themeLabel.value}${prefs.value.theme === systemTheme.value ? ' · matches system' : ''}`)
function cycleMode() {
  const order = ['light', 'dark', 'system'] as const
  const next = order[(order.indexOf(prefs.value.theme) + 1) % order.length]
  // persist to the profile (usePrefs.patch also applies colorMode.preference);
  // writing colorMode.preference directly is localStorage-only and gets
  // overwritten by usePrefs().load() on the next full load.
  void patch({ theme: next })
}
</script>

<template>
  <header class="sticky top-0 z-30 flex items-center gap-2 h-14 px-3 md:px-4 border-b border-default bg-default/80 backdrop-blur">
    <UButton icon="i-lucide-menu" color="neutral" variant="ghost" class="lg:hidden" aria-label="Open mailbox menu" @click="emit('openMenu')" />
    <NuxtLink to="/inbox" class="flex items-center gap-2 font-semibold tracking-tight shrink-0">
      <BrandMark :size="22" />
      <span class="hidden sm:inline">MailCollect</span>
    </NuxtLink>

    <USelect
      v-if="nsOptions.length > 1"
      :model-value="activeNs"
      :items="nsOptions"
      value-key="value"
      size="xs"
      class="w-28 sm:w-36 shrink-0"
      aria-label="Namespace"
      data-testid="namespace-picker"
      @update:model-value="onNsChange"
    />

    <div class="flex-1 max-w-xl mx-2">
      <UInput
        v-model="searchInput"
        icon="i-lucide-search"
        placeholder="Search mail…"
        size="sm"
        class="w-full"
        aria-label="Search mail"
      />
    </div>

    <UTooltip :text="`Live updates: ${mode}`">
      <span class="flex items-center gap-1.5 text-xs text-dimmed">
        <span
          class="size-2 rounded-full"
          :class="mode === 'ws' ? 'bg-success' : mode === 'polling' ? 'bg-warning' : 'bg-dimmed'"
        />
        <span class="hidden md:inline">{{ mode === 'ws' ? 'live' : mode === 'polling' ? 'polling' : 'offline' }}</span>
      </span>
    </UTooltip>

    <UButton v-if="user && !proxyMode" icon="i-lucide-zap" color="neutral" variant="ghost" size="sm" aria-label="Simulate incoming mail" title="Simulate incoming mail (dev)" @click="simulate" />

    <!-- keep the control client-only: the live system-theme hint is resolved
         from matchMedia in onMounted, so SSR renders the initial state only -->
    <ClientOnly>
      <UTooltip :text="themeTooltip">
        <UButton
          :icon="themeIcon" color="neutral" variant="ghost" size="sm"
          :aria-label="`Theme: ${themeTooltip}. Cycle light / dark / auto theme`" @click="cycleMode"
        />
      </UTooltip>
      <template #fallback>
        <UButton icon="i-lucide-sun-moon" color="neutral" variant="ghost" size="sm" disabled aria-label="Theme" />
      </template>
    </ClientOnly>

    <UDropdownMenu v-if="user" :items="userItems">
      <UButton color="neutral" variant="ghost" size="sm" class="gap-1.5">
        <UAvatar :name="user.name ?? user.email" size="xs" />
        <span class="hidden md:inline max-w-32 truncate">{{ user.name ?? user.email }}</span>
      </UButton>
    </UDropdownMenu>
    <UButton v-else label="Sign in" size="sm" variant="subtle" @click="navigateTo('/login')" />
  </header>
</template>
