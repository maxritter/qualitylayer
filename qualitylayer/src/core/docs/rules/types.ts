import type { Ctx, ValidationError } from "../../../ctx.ts"
import { extractFences, type Fence } from "../fence-scanner.ts"
import type { Outline } from "../outline.ts"
import type { DocSchema, DocType } from "../schema.ts"

export type RuleInput = {
  ctx: Ctx
  taskDir: string
  /** Working tree root the task folder lives in, or null when it has none. */
  repoRoot: string | null
  docName: string
  markdown: string
  schema: DocSchema
  task: {
    type: DocType
    ui: boolean
    /** The way the task runs, as its Plan records it; absent means the full workflow. */
    profile?: "small" | "full"
    /** The task's stage as its Plan records it; unset when the folder has none yet. */
    stage?: string
    /** Set when the task started from an existing plan. */
    origin?: "existing-plan"
  }
  /** The task's runtime folder, where QualityLayer records what it wrote; null when unknown. */
  runtimeDir: string | null
  /** Successful scoped commit releases, supplied only for a recorded running task. */
  committedSlices?: ReadonlySet<number>
  /** The document's slices and cards, parsed lazily, once per validation run. */
  outline(): Outline
  fences(): Fence[]
  /** The repository's files, listed once per validation; null when git cannot list them. */
  repoFiles?(): Promise<string[] | null>
}

export type Rule = (input: RuleInput) => Promise<ValidationError[]> | ValidationError[]

export const verr = (
  line: number,
  rule: string,
  message: string,
  fix_hint: string,
  severity: "error" | "warning" = "error",
): ValidationError => ({ line, rule, message, fix_hint, severity })

/** Lines of the document with their 1-based numbers, skipping fenced blocks. */
export function proseLines(markdown: string): { text: string; line: number }[] {
  const out: { text: string; line: number }[] = []
  const fences = extractFences(markdown)
  markdown.split(/\r?\n/).forEach((text, index) => {
    if (!fences.some((f) => index + 1 >= f.line && index + 1 <= f.endLine))
      out.push({ text, line: index + 1 })
  })
  return out
}

/** A decision is the person's call when it says `late: true` (also `**Late:** true`). */
export const isYourCall = (text: string): boolean =>
  /^(?:\*\*late:\*\*|late:)\s*true\s*$/im.test(text.replace(/^\s+/gm, ""))

/** Line range [start, end) of each `## ` section, keyed by heading text. */
export function sectionRanges(markdown: string): { heading: string; start: number; end: number }[] {
  const lines = markdown.split(/\r?\n/)
  const ranges: { heading: string; start: number; end: number }[] = []
  proseLines(markdown).forEach(({ text, line }) => {
    const match = text.match(/^## (.+)$/)
    if (match?.[1] === undefined) return
    const last = ranges[ranges.length - 1]
    if (last !== undefined) last.end = line
    ranges.push({ heading: match[1].trim(), start: line, end: lines.length + 1 })
  })
  return ranges
}
