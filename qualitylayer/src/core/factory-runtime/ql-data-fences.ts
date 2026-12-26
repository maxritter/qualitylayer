// The ` ```ql-data ` blocks of a Markdown document.

import type { ComponentRef } from "../../factory-contracts.ts"
import { fenceBodyStart, skipWhitespace } from "../text-boundaries.ts"

const QL_DATA_OPEN = "```ql-data"
const REF_PREFIX = "component="

function refEnd(text: string, at: number): number {
  let end = at
  while (end < text.length && text.charAt(end) !== "`" && !/\s/.test(text.charAt(end))) end++
  return end
}

/** `/```ql-data\s+(?:component=)?([^\s`]+)\s*\r?\n([\s\S]*?)```/g` in one linear pass. */
function* qlDataFences(markdown: string): Generator<{ ref: string; body: string }> {
  let open = markdown.indexOf(QL_DATA_OPEN)
  while (open !== -1) {
    const afterOpen = open + QL_DATA_OPEN.length
    const refStart = skipWhitespace(markdown, afterOpen)
    const end = refEnd(markdown, refStart)
    const bodyStart = refStart > afterOpen && end > refStart ? fenceBodyStart(markdown, end) : -1
    if (bodyStart === -1) {
      open = markdown.indexOf(QL_DATA_OPEN, open + 1)
      continue
    }
    // No later block can close once this one cannot.
    const close = markdown.indexOf("```", bodyStart)
    if (close === -1) return
    // The optional prefix needs a reference after it; otherwise `component=` itself is the reference.
    const prefixed = markdown.startsWith(REF_PREFIX, refStart) && end > refStart + REF_PREFIX.length
    yield {
      ref: markdown.slice(prefixed ? refStart + REF_PREFIX.length : refStart, end),
      body: markdown.slice(bodyStart, close),
    }
    open = markdown.indexOf(QL_DATA_OPEN, close + 3)
  }
}

/**
 * Extract fenced ` ```ql-data <component-ref> ` or ` ```ql-data component=<component-ref> `
 * JSON payload blocks from a Markdown document.
 */
export function extractQlDataFences(
  markdown: string,
): Map<ComponentRef, { rawJson: string; data: unknown | null; error?: string }> {
  const out = new Map<ComponentRef, { rawJson: string; data: unknown | null; error?: string }>()
  for (const fence of qlDataFences(markdown)) {
    const ref = fence.ref as ComponentRef
    const body = fence.body
    try {
      out.set(ref, { rawJson: body, data: JSON.parse(body) })
    } catch (error) {
      out.set(ref, {
        rawJson: body,
        data: null,
        error: error instanceof Error ? error.message : "Invalid JSON inside ql-data block.",
      })
    }
  }
  return out
}
