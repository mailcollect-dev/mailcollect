// Tool result builders: every structured tool returns the payload as BOTH
// `structuredContent` (validated against its outputSchema) and a compact JSON
// text block — hosts differ in which one they show the model.
import type { CallToolResult } from '@modelcontextprotocol/server'
import { ToolError } from './errors.js'

export type ToolContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string }
  | { type: 'resource'; resource: { uri: string; mimeType: string; blob: string } }

/** Structured success: structuredContent + the same payload as compact JSON text. */
export function ok(payload: object): CallToolResult {
  const structured = payload as Record<string, unknown>
  return {
    content: [{ type: 'text', text: JSON.stringify(payload) }],
    structuredContent: structured,
  }
}

/** Content-block-only success (images, attachments): no structuredContent. */
export function contentOnly(blocks: ToolContentBlock[]): CallToolResult {
  return { content: blocks } as unknown as CallToolResult
}

/** Tool error: JSON-RPC success with `isError: true` and a text explanation. */
export function fail(message: string): CallToolResult {
  return { content: [{ type: 'text', text: message }], isError: true }
}

/** Converts anything thrown into a tool-error message. ToolError text is kept verbatim. */
export function toolErrorText(err: unknown): string {
  if (err instanceof ToolError) return err.message
  if (err instanceof Error) return `INTERNAL: ${err.message}`
  return `INTERNAL: ${String(err)}`
}

/** Wraps a handler so no exception escapes as a protocol error. */
export function guarded<Args, Ctx>(
  fn: (args: Args, ctx: Ctx) => Promise<CallToolResult>,
): (args: Args, ctx: Ctx) => Promise<CallToolResult> {
  return async (args, ctx) => {
    try {
      return await fn(args, ctx)
    } catch (err) {
      return fail(toolErrorText(err))
    }
  }
}
