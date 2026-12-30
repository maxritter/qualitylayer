// What changed in the Plan that the person has not seen: what the agent changed after they approved it
// (`plan amend` records each with its reason), and what it changed for a message that asked for the
// change and approved the Plan at once, with those words.

export type PlanAmend = { at: number; note: string; asked?: string }

type Event = Record<string, unknown>

/** An amendment of the build alone, or one the person agreed to by itself, is not a change they did not see. */
function unseen({ event, by, changed, asked }: Event): boolean {
  if (event === "gate_decided") return typeof changed === "string"
  if (event !== "plan_amended" || (by !== "agent" && asked === undefined)) return false
  const files: unknown[] = Array.isArray(changed) ? changed : []
  return files.some((name) => typeof name === "string" && name.endsWith("plan.md"))
}

/** Oldest first. */
export function planAmends(events: readonly Event[] | undefined): PlanAmend[] {
  return (events ?? [])
    .filter(unseen)
    .flatMap(({ event, changed, note, asked, ts }) => {
      const said = event === "gate_decided" ? changed : note
      if (typeof said !== "string" || said.trim() === "" || typeof ts !== "number") return []
      return [{ at: ts, note: said.trim(), ...(typeof asked === "string" ? { asked } : {}) }]
    })
    .toSorted((a, b) => a.at - b.at)
}
