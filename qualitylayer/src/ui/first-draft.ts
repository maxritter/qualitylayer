// The request someone had begun before the tour, kept in this browser across the page load that ends it.
import { isNativeAgent } from "../core/agents/ids.ts"
import type { DefaultsAgent } from "../core/config-values.ts"

const FIRST_DRAFT_PREF = "qualitylayer-first-task-draft-v1"
/** The most this browser is asked to keep. */
const LIMIT = 256_000

export type FirstDraft = { request: string; agent: DefaultsAgent }

function parsed(value: unknown): FirstDraft | null {
  if (typeof value !== "object" || value === null) return null
  const record = value as { request?: unknown; agent?: unknown }
  if (typeof record.request !== "string") return null
  const agent = record.agent
  if (!isNativeAgent(agent) && agent !== "other") return null
  return { request: record.request, agent }
}

export function readFirstDraft(): FirstDraft | null {
  try {
    const raw = localStorage.getItem(FIRST_DRAFT_PREF)
    return raw === null || raw.length > LIMIT ? null : parsed(JSON.parse(raw))
  } catch {
    return null
  }
}

/** False when it could not be kept: the tour then does not start, so nothing typed is lost. */
export function keepFirstDraft(draft: FirstDraft): boolean {
  const kept = JSON.stringify(draft)
  if (kept.length > LIMIT) return false
  try {
    localStorage.setItem(FIRST_DRAFT_PREF, kept)
    return true
  } catch {
    return false
  }
}
