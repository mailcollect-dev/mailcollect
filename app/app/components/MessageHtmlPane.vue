<script setup lang="ts">
const props = defineProps<{ html: string; allowImages: boolean }>()

const srcdoc = computed(() => [
  '<!doctype html><html><head><meta charset="utf-8">',
  '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src ',
  props.allowImages ? "data: https: http:" : "'none'",
  '; font-src \'none\'; form-action \'none\'">',
  '<style>body{margin:0;padding:14px;font-family:ui-sans-serif,system-ui,sans-serif;font-size:14px;color:#1f2937;background:#fff;line-height:1.5}',
  'img{max-width:100%;height:auto}a{color:#0284c7}</style>',
  '</head><body>',
  props.html,
  '</body></html>',
].join(''))
</script>

<template>
  <iframe
    :srcdoc="srcdoc"
    sandbox=""
    class="w-full h-[60vh] rounded-lg border border-default bg-white"
    title="Rendered HTML email (sandboxed)"
  />
</template>
