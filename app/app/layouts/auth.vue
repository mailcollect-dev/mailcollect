<template>
  <div class="min-h-screen flex items-center justify-center bg-default p-4">
    <div class="w-full max-w-md">
      <div class="flex items-center gap-3 mb-6 justify-center">
        <UIcon name="i-lucide-inbox" class="size-8 text-primary" />
        <span class="text-2xl font-semibold tracking-tight">MailCollect</span>
      </div>
      <slot />
      <p class="text-xs text-dimmed text-center mt-8">
        Mail trap for development — captures outgoing mail, never delivers it.
      </p>
    </div>
  </div>
</template>
