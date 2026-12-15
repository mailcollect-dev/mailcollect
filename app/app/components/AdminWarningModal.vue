<script setup lang="ts">
// Blocking first-login admin warning (PROJECT_NOTES): keep vs restrict anonymous.
// Not dismissible without an explicit choice.
import { apiFetch, errMessage } from '~/composables/useApi'

const { user, isAdmin } = useSession()
const { prefs, patch } = usePrefs()
const toast = useToast()

const show = computed(() =>
  isAdmin.value && !prefs.value.adminWarningSeen && settingsFlag.value,
)

const settingsFlag = ref(true)
watch([isAdmin, user], async () => {
  if (!isAdmin.value) return
  try {
    const s = await apiFetch<{ seededAllowAllActive: boolean }>('/api/v1/admin/settings')
    settingsFlag.value = s.seededAllowAllActive
  } catch {
    settingsFlag.value = true
  }
}, { immediate: true })

async function keep() {
  await patch({ adminWarningSeen: true })
  toast.add({ title: 'Anonymous access kept', description: 'The seeded allow-all rule stays active.', color: 'info' })
}

async function restrict() {
  try {
    await apiFetch('/api/v1/admin/settings', { method: 'PATCH', body: { seededAllowAllActive: false } })
    await patch({ adminWarningSeen: true })
    toast.add({ title: 'Anonymous visibility restricted', description: 'Seeded allow-all rule disabled. Re-enable in Admin → Settings.', color: 'success' })
  } catch (e) {
    toast.add({ title: 'Could not restrict', description: errMessage(e), color: 'error' })
  }
}
</script>

<template>
  <div
    v-if="show"
    class="fixed inset-0 z-[100] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
    role="alertdialog"
    aria-modal="true"
    aria-labelledby="anon-warning-title"
  >
    <UCard class="max-w-lg w-full">
      <div class="flex items-start gap-3">
        <UIcon name="i-lucide-shield-alert" class="size-8 text-warning shrink-0" />
        <div>
          <h2 id="anon-warning-title" class="text-lg font-semibold">Anonymous access is enabled</h2>
          <p class="text-sm text-muted mt-2">
            By default, all incoming messages are visible to anonymous users through the
            seeded <code>allow all → anonymous</code> visibility rule. This is what makes
            zero-config local use work — but on a shared or team deployment you probably
            want to restrict it.
          </p>
          <p class="text-xs text-dimmed mt-2">
            Deny rules always win over allow rules, so you can also fine-tune this later in
            Admin → Visibility rules.
          </p>
        </div>
      </div>
      <template #footer>
        <div class="flex flex-col sm:flex-row gap-2 w-full justify-end pt-2">
          <UButton color="neutral" variant="outline" @click="keep">
            Keep anonymous access
          </UButton>
          <UButton color="primary" @click="restrict">
            Restrict anonymous visibility
          </UButton>
        </div>
      </template>
    </UCard>
  </div>
</template>
