<script setup lang="ts">
const props = defineProps<{ html: string; allowImages: boolean }>()

// Blocked remote images must not even hit the network: rewrite them to an
// inline placeholder (a "blocked" SVG data URI) so the iframe never fires a
// request the CSP would refuse — no CSP console errors, no failed requests,
// and the placeholder communicates why (mirrors real webmail behavior).
const BLOCKED_PLACEHOLDER =
  'data:image/svg+xml;charset=utf-8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="40">' +
    '<rect width="240" height="40" rx="6" fill="#eef2f7" stroke="#cbd5e1"/>' +
    '<text x="12" y="25" font-family="sans-serif" font-size="12" fill="#64748b">remote image blocked</text></svg>')

function rewriteBlockedImages(html: string): string {
  return html.replace(/<img\b[^>]*>/gi, (tag) => {
    const m = /\bsrc\s*=\s*("([^"]*)"|'([^']*)')/i.exec(tag)
    const src = m ? (m[2] ?? m[3] ?? '') : ''
    if (!/^https?:/i.test(src)) return tag
    return tag.replace(m![0], `src="${BLOCKED_PLACEHOLDER}" title="Remote image blocked — use Load images"`)
  })
}

const srcdoc = computed(() => [
  '<!doctype html><html><head><meta charset="utf-8">',
  '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src ',
  props.allowImages ? "data: https: http:" : "data:",
  '; font-src \'none\'; form-action \'none\'">',
  '<style>body{margin:0;padding:14px;font-family:ui-sans-serif,system-ui,sans-serif;font-size:14px;color:#1f2937;background:#fff;line-height:1.5}',
  'img{max-width:100%;height:auto}a{color:#0284c7}</style>',
  '</head><body>',
  props.allowImages ? props.html : rewriteBlockedImages(props.html),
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
