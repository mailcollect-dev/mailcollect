<script setup lang="ts">
// Case-insensitive match highlighting for search results. Rendered as text
// segments inside <mark> — no v-html, so raw user text is never injected.
const props = defineProps<{ text: string; query: string }>()

interface Seg { t: string; m: boolean }

const segments = computed<Seg[]>(() => {
  const hay = props.text ?? ''
  const needle = props.query.trim().toLowerCase()
  if (!needle) return [{ t: hay, m: false }]
  const low = hay.toLowerCase()
  const out: Seg[] = []
  let i = 0
  for (;;) {
    const j = low.indexOf(needle, i)
    if (j === -1) { out.push({ t: hay.slice(i), m: false }); break }
    if (j > i) out.push({ t: hay.slice(i, j), m: false })
    out.push({ t: hay.slice(j, j + needle.length), m: true })
    i = j + needle.length
  }
  return out
})
</script>

<template>
  <template v-for="(s, i) in segments" :key="i">
    <mark v-if="s.m" class="bg-warning/25 text-inherit rounded-sm">{{ s.t }}</mark>
    <template v-else>{{ s.t }}</template>
  </template>
</template>
