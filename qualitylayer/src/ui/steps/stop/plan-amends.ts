// What the agent changed in the Plan after the person approved it: a change to what was approved is
// always one they can see (`plan amend` records each with its reason).

export type PlanAmend = { at: number; note: string }

/**
 * An amendment of the build alone, or one the person agreed to themselves, is not a change they did
 * not see. Oldest first.
 */
export function planAmends(events: readonly Record<string, unknown>[] | undefined): PlanAmend[] {
  const out: PlanAmend[] = []
  for (const { event, by, changed, note, ts } of events ?? []) {
    if (event !== "plan_amended" || by !== "agent") continue
    const files: unknown[] = Array.isArray(changed) ? changed : []
    if (!files.some((name) => typeof name === "string" && name.endsWith("plan.md"))) continue
    if (typeof note !== "string" || note.trim() === "" || typeof ts !== "number") continue
    out.push({ at: ts, note: note.trim() })
  }
  return out.toSorted((a, b) => a.at - b.at)
}
