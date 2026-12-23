// Whether a Plan has any text of its own yet. The page, the approval and Home read it from here, so
// none of them offers a template as a Plan that is ready.

import { marked, type Token } from "marked"
import planSchema from "../workflow/schemas/plan.json" with { type: "json" }
import { parseDoc } from "./docs/frontmatter.ts"
import { parseMarkers, withoutMarkerText } from "./docs/markers.ts"

const PLAN_LEAD = new Set(
  planSchema.sections
    .filter((section) => section.show === "lead")
    .map((section) => section.heading),
)

function isPlaceholder(token: Token): boolean {
  if (token.type === "space") return true
  if (token.type === "html" && /^<!--[\s\S]*-->$/.test(token.raw.trim())) return true
  if (token.type === "paragraph" && /^Not written yet\.?$/i.test(token.text.trim())) return true
  return token.type === "table" && token.rows.length === 0
}

const isRequest = (token: Token, section: string): boolean =>
  token.type === "blockquote" && (section === "Problem" || section === "Your request")

/**
 * Whether no lead section has authored text, and the request the template quotes. Managed fallbacks
 * and decisions are not the Plan's draft.
 */
export function unwrittenPlan(body: string): { quote: string } | null {
  let section = ""
  let quote = ""
  for (const token of marked.lexer(withoutMarkerText(body))) {
    if (token.type === "heading") {
      if (token.depth === 2) section = token.text
      continue
    }
    if (quote === "" && isRequest(token, section)) {
      quote = token.raw
      continue
    }
    if (PLAN_LEAD.has(section) && !isPlaceholder(token)) return null
  }
  return { quote }
}

/** Whether the Plan's file still holds only its template: no text and no artifact of its own. */
export function planIsUnwritten(markdown: string): boolean {
  const { body } = parseDoc(markdown)
  const drawn = parseMarkers(body).markers.some((marker) => marker.name === "artifact")
  return !drawn && unwrittenPlan(body) !== null
}
