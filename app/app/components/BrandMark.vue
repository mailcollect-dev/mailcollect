<script setup lang="ts">
// MailCollect brand mark (envelope flap + catch tray) — from the site brand kit.
// Flap uses the brand accent (contrast-safe variant on light, brand green in
// dark); the tray follows the surrounding text color. Source: mailcollect-site
// repo, brand/build.mjs — regenerate there and copy, don't hand-edit.
withDefaults(defineProps<{ size?: number }>(), { size: 22 })
</script>

<template>
  <svg
    :width="size"
    :height="size"
    viewBox="0 0 64 64"
    class="shrink-0"
    aria-hidden="true"
  >
    <path
      d="M16 23 L32 36 L48 23"
      fill="none"
      stroke-width="5"
      stroke-linecap="round"
      stroke-linejoin="round"
      class="stroke-[#0b8f5e] dark:stroke-[#2de2a0]"
    />
    <path
      d="M16 23 L16 44 L48 44 L48 23"
      fill="none"
      stroke-width="5"
      stroke-linecap="round"
      stroke-linejoin="round"
      class="stroke-current opacity-60"
    />
  </svg>
</template>
