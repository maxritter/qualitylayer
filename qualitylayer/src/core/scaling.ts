// Who else reads a task's Plan and its change, beside the reviewers `done` hands out: the settings and
// the person's own words (`task override`). Plain values, so the App's pages import it too.

import type { Result } from "../ctx.ts"
import type { Task } from "./task/store.ts"

/** The switches `task override` accepts. */
export const OVERRIDES = [
  "+security",
  "-security",
  // The second opinion on the Plan and on the change together, or on one of them.
  "+second-opinion",
  "-second-opinion",
  "+second-opinion:plan",
  "-second-opinion:plan",
  "+second-opinion:change",
  "-second-opinion:change",
] as const

export type Flow = {
  /** Another agent reads the Plan before the person is told (Settings › Second opinion › On the Plan). */
  planReview: boolean
  /** Another agent reads the built change (Settings › Second opinion › On the built change). */
  changeSecondOpinion: boolean
}

/** Why no fresh reviewer read the change: Settings switched it off, or the change is small enough. */
export type ReviewSkip = "off" | "small"

/** A Trust boundary line that names something crossing it. */
export const crossesBoundary = (line: string | null): boolean =>
  line !== null && line.trim() !== "" && !/^none\b/i.test(line.trim())

/** Whether the task's words switch the second opinion on or off for one point, or for both. */
export function opinionWord(
  { overrides }: Pick<Task, "overrides">,
  point: "plan" | "change",
): boolean | null {
  const says = (sign: "+" | "-") =>
    overrides.includes(`${sign}second-opinion`) ||
    overrides.includes(`${sign}second-opinion:${point}`)
  return says("-") ? false : says("+") ? true : null
}

/**
 * `task override +security -second-opinion`: each word switches a review on or off for this task,
 * replacing its opposite. Refused: a word outside the vocabulary.
 */
export function applyOverrides(current: readonly string[], words: string[]): Result<string[]> {
  const known = OVERRIDES as readonly string[]
  const out = [...current]
  if (words.length === 0) {
    return {
      ok: false,
      error: { code: "bad_args", message: `name an override: ${known.join(", ")}` },
    }
  }
  for (const word of words) {
    if (!known.includes(word)) {
      return {
        ok: false,
        error: {
          code: "bad_args",
          message: `"${word}" is not an override; the overrides are ${known.join(", ")}`,
        },
      }
    }
    const name = word.slice(1).replace(/:all$/, "")
    // A word replaces every earlier word about the same rule: the last one said counts.
    for (let i = out.length - 1; i >= 0; i--)
      if ((out[i] ?? "").slice(1).replace(/:all$/, "") === name) out.splice(i, 1)
    out.push(word)
  }
  return { ok: true, data: out }
}

/** The roles a fresh-context helper is handed out for, with what the instructions call its subagent. */
export const HELPER_ROLES = {
  research: "research",
  "plan-review": "Plan review",
  "artifact-check": "artifact check",
  /** A Chat build's slice (`chat build`); a workflow build's session builds its own slices. */
  slice: "slice build",
  security: "security review",
  judge: "verify judge",
  /** A review a factory's own stage or Verify asks for. */
  "stage-review": "review",
} as const
export type HelperRole = keyof typeof HELPER_ROLES

export const helperRoleName = (role: HelperRole): string => HELPER_ROLES[role]
