// MCP tool output contracts. Derived from the shared zod contracts where the
// shape is the same; extended/trimmed where the MCP tool reshapes a response
// (MessageView, AnalysisOut without screenshot base64, capped templates...).
import {
  z,
  MessageSummary,
  AttachmentMeta,
  LinkCheckSummary,
  CompatReport,
  SpamReport,
  TemplateGroup,
} from '@mailcollect/shared'

/** Detail view returned by get_message / wait_for_message (body truncated to maxChars). */
export const MessageViewSchema = MessageSummary.extend({
  cc: z.array(z.string()),
  bcc: z.array(z.string()),
  messageId: z.string().nullable(),
  inReplyTo: z.string().nullable(),
  references: z.array(z.string()),
  headers: z.array(z.object({ name: z.string(), value: z.string() })).optional(),
  attachments: z.array(AttachmentMeta),
  format: z.enum(['text', 'html', 'raw']),
  body: z.string().nullable(),
  bodyTotalChars: z.number().int().nonnegative(),
  bodyTruncated: z.boolean(),
})
export type MessageView = z.infer<typeof MessageViewSchema>

export const ListOutSchema = z.object({
  items: z.array(MessageSummary),
  nextCursor: z.string().nullable(),
  total: z.number().int().nonnegative(),
})

export const SearchOutSchema = z.object({
  items: z.array(MessageSummary),
  total: z.number().int().nonnegative(),
  q: z.string(),
  nextCursor: z.null(),
})

export const WaitOutSchema = z.object({
  timedOut: z.boolean(),
  message: z.union([MessageViewSchema, MessageSummary]).nullable(),
  timeoutSeconds: z.number().optional(),
})

const ScreenshotShotMeta = z.object({
  profile: z.string(),
  mimeType: z.string(),
  width: z.number().int(),
  height: z.number().int(),
})

const ScreenshotReportMeta = z.object({
  capturedAt: z.string(),
  available: z.boolean(),
  shots: z.array(ScreenshotShotMeta).optional(),
  error: z.string().nullable().optional(),
})

// Mirror of MessageAnalysisView.template (inline in shared/src/index.ts).
const TemplateRefSchema = z.object({
  detectedAt: z.string(),
  templateId: z.string(),
  senderDomain: z.string().nullable(),
  label: z.string(),
  siblingCount: z.number().int().nonnegative(),
})

/** GET /messages/:id/analysis with the screenshot base64 stripped (served on demand). */
export const AnalysisOutSchema = z.object({
  linkCheckEnabled: z.boolean(),
  links: LinkCheckSummary.nullable(),
  compat: CompatReport.nullable(),
  spam: SpamReport.nullable(),
  screenshots: ScreenshotReportMeta.nullable(),
  template: TemplateRefSchema.nullable().optional(),
  capabilities: z.object({
    linkCheck: z.boolean(),
    spam: z.boolean(),
    screenshots: z.boolean(),
  }),
})
export type AnalysisOut = z.infer<typeof AnalysisOutSchema>

export const TemplateGroupOutSchema = TemplateGroup.extend({
  messageIdsTruncated: z.boolean(),
  totalMessageIds: z.number().int().nonnegative(),
})

export const TemplatesOutSchema = z.object({
  groups: z.array(TemplateGroupOutSchema),
  totalGroups: z.number().int().nonnegative(),
})

export const StateOutSchema = z.object({
  messageId: z.string(),
  state: z
    .object({
      read: z.boolean(),
      deleted: z.boolean(),
      starred: z.boolean(),
      folderIds: z.array(z.string()),
    })
    .nullable(),
})

export const MoveOutSchema = z.object({
  messageId: z.string(),
  folder: z.object({ id: z.string(), name: z.string() }),
  folderIds: z.array(z.string()),
})

export const DeleteOutSchema = z.object({ ok: z.literal(true) })
