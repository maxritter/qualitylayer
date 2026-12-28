import type { PricingContext, Tokens } from "./prices.ts"
import type { UsageBilling } from "./usage-billing.ts"

export type Call = {
  id?: string
  /** Native accounting identity shared by durable receipts replayed in different sessions. */
  accountingId?: string
  /** Exact native event IDs written by earlier ledger adapters. */
  legacyIds?: string[]
  at: number | null
  model: string
  tokens: Tokens
  pricing?: PricingContext
  /** Present only when the native record explicitly reports dollars, never credits or request units. */
  reportedUsd?: number
  /** Copilot credit usage valued at $0.01 per credit; never money billed. */
  reportedCreditValueUsd?: number
  nativeCredits?: { amount?: number; status: "complete" | "partial" | "unavailable" }
  billing?: UsageBilling
  missingTokens?: boolean
}

/** Combine availability without turning an unknown zero into a reported amount. */
export function mergeNativeCredits(
  a: Call["nativeCredits"],
  b: Call["nativeCredits"],
): Call["nativeCredits"] {
  if (!a) return b
  if (!b) return a
  return {
    ...(a.amount !== undefined || b.amount !== undefined
      ? { amount: (a.amount ?? 0) + (b.amount ?? 0) }
      : {}),
    status: a.status === b.status ? a.status : "partial",
  }
}

/** One parsed row at a time: a transcript's rows are never all held at once. */
export function* transcriptRows(text: string): Generator<Record<string, unknown>> {
  let start = 0
  while (start < text.length) {
    let end = text.indexOf("\n", start)
    if (end < 0) end = text.length
    const line = text.slice(start, end)
    start = end + 1
    if (line.trim() === "") continue
    try {
      yield JSON.parse(line) as Record<string, unknown>
    } catch {
      // a torn last line of a transcript still being written
    }
  }
}

/** Only commands that name a progress id can name a helper: the rest are not kept. */
export const NAMES_HELPER = "qualitylayer progress "

export const timeOf = (row: Record<string, unknown>): number | null => {
  const at = typeof row.timestamp === "string" ? Date.parse(row.timestamp) : Number.NaN
  return Number.isNaN(at) ? null : at
}

/** The text of a message's content, whether a string or a list of parts. */
export function textOf(content: unknown): string {
  if (typeof content === "string") return content
  if (!Array.isArray(content)) return ""
  return content
    .map((part) =>
      typeof part === "object" &&
      part !== null &&
      typeof (part as { text?: unknown }).text === "string"
        ? (part as { text: string }).text
        : "",
    )
    .join("\n")
}

/** The helper a brief started, from the progress command every brief carries; null for none. */
export function helperIdOf(prompt: string | null): string | null {
  if (prompt === null) return null
  for (const [, words = ""] of prompt.matchAll(/qualitylayer progress ([^\n`]*)/g)) {
    // `progress done --agent <id>`; briefs before version 16 said `progress <id> done`.
    const named = /--agent[ =]([A-Za-z0-9][\w.-]*)/.exec(words)?.[1]
    const id = named ?? /^[A-Za-z0-9][\w.-]*/.exec(words)?.[0]
    if (id !== undefined && id !== "build" && id !== "done") return id
  }
  return null
}

/** The id a helper's brief names, found anywhere in its transcript: a brief is often a file it reads. */
export type Brief = { helper: string | null }

/**
 * What a transcript's brief names. The helper's id comes from its own first prompt, else from the
 * commands it ran itself, and only then from anywhere in the text (a brief it merely read): a log
 * or report that quotes another helper's progress command must not become this helper's id.
 */
export function scanBrief(
  text: string,
  own?: { prompt: string | null; commands: string[] },
): Brief {
  return {
    helper:
      own === undefined
        ? helperIdOf(text)
        : (helperIdOf(own.prompt) ?? helperIdOf(own.commands.join("\n")) ?? helperIdOf(text)),
  }
}
