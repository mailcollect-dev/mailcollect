// HTML client-compatibility scoring (PROJECT_NOTES: Mailpit Parity -> HTML
// client-compatibility scoring). Static, local analysis — no network, no new
// dependencies: scans the HTML body for well-known email-client risks
// (flexbox/grid, external CSS, unsupported form/media tags, web fonts, ...)
// and produces a 0-100 score + grade + findings list shown in the message
// detail analysis panel.
import type { CompatFinding, CompatReport } from '@mailcollect/shared'

interface Rule {
  feature: string
  severity: 'high' | 'medium' | 'low'
  deduction: number
  note: string
  test: RegExp
  /** Ignore matches inside <head>/comments? default scans the whole document. */
}

const RULES: Rule[] = [
  {
    feature: 'external_stylesheet',
    severity: 'high',
    deduction: 15,
    note: 'External <link rel="stylesheet"> is stripped by Gmail and most webmail; inline styles are required.',
    test: /<link\b[^>]*rel\s*=\s*["']?stylesheet/i,
  },
  {
    feature: 'script',
    severity: 'high',
    deduction: 10,
    note: '<script> is stripped by every major email client.',
    test: /<script\b/i,
  },
  {
    feature: 'flex_grid',
    severity: 'high',
    deduction: 15,
    note: 'CSS flexbox/grid layout is unsupported in Outlook (Word engine) and many clients; use tables instead.',
    test: /display\s*:\s*(?:inline-)?(?:flex|grid)\b/i,
  },
  {
    feature: 'position_fixed',
    severity: 'medium',
    deduction: 8,
    note: 'position: fixed/sticky is unsupported in most email clients.',
    test: /position\s*:\s*(?:fixed|sticky)\b/i,
  },
  {
    feature: 'css_import',
    severity: 'medium',
    deduction: 8,
    note: '@import in styles is stripped by Gmail and others.',
    test: /@import\b/i,
  },
  {
    feature: 'interactive_tags',
    severity: 'medium',
    deduction: 10,
    note: '<form>/<input>/<video>/<audio>/<canvas> are unsupported in email; clients hide or strip them.',
    test: /<(?:form|input|button|video|audio|canvas)\b/i,
  },
  {
    feature: 'web_fonts',
    severity: 'low',
    deduction: 4,
    note: '@font-face / remote web fonts are supported inconsistently (Outlook ignores them).',
    test: /@font-face\b/i,
  },
  {
    feature: 'media_queries',
    severity: 'low',
    deduction: 4,
    note: '@media queries are ignored by Outlook desktop and some webmail.',
    test: /@media\b/i,
  },
  {
    feature: 'css_background_image',
    severity: 'medium',
    deduction: 5,
    note: 'CSS background-image is unsupported in Outlook desktop (use a VML fallback).',
    test: /background(?:-image)?\s*:[^;}]*url\s*\(/i,
  },
  {
    feature: 'modern_css_visuals',
    severity: 'low',
    deduction: 3,
    note: 'border-radius / box-shadow / linear-gradient degrade in Outlook desktop.',
    test: /(?:border-radius|box-shadow|linear-gradient)\s*:/i,
  },
]

function gradeFor(score: number): CompatReport['grade'] {
  if (score >= 90) return 'A'
  if (score >= 80) return 'B'
  if (score >= 70) return 'C'
  if (score >= 60) return 'D'
  return 'F'
}

/** Count <img> tags missing width/height attributes (layout shift risk). */
function imagesWithoutDimensions(html: string): number {
  const imgs = html.match(/<img\b[^>]*>/gi) ?? []
  let missing = 0
  for (const tag of imgs) {
    if (!/\bwidth\s*=/.test(tag) || !/\bheight\s*=/.test(tag)) missing++
  }
  return missing
}

export function scoreHtmlCompat(html: string | null | undefined, now = new Date()): CompatReport {
  const scoredAt = now.toISOString()
  if (!html || html.trim().length === 0) {
    return {
      scoredAt,
      score: 100,
      grade: 'A',
      findings: [{ feature: 'plain_text', severity: 'low', note: 'No HTML body — nothing to score.' }],
    }
  }
  const findings: CompatFinding[] = []
  let deduction = 0
  for (const rule of RULES) {
    if (rule.test.test(html)) {
      findings.push({ feature: rule.feature, severity: rule.severity, note: rule.note })
      deduction += rule.deduction
    }
  }
  const missingDims = imagesWithoutDimensions(html)
  if (missingDims > 0) {
    findings.push({
      feature: 'images_without_dimensions',
      severity: 'low',
      note: `${missingDims} <img> tag(s) lack width/height attributes (rendering/layout shift in some clients).`,
    })
    deduction += 2
  }
  const score = Math.max(0, Math.min(100, 100 - deduction))
  return { scoredAt, score, grade: gradeFor(score), findings }
}
