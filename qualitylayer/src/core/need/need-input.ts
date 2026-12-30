// Validation, splitting, and default guidance for recorded task needs.

import { join } from "node:path"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { looksLikeKey } from "./key.ts"
import { NEED_KINDS, type NeedInput, type NeedKind, parseNeedTaskId } from "./need.ts"

/** Text that names QualityLayer's own job: a `qualitylayer` command or `check slice`. */
const OWN_JOB = /\bqualitylayer\b|\bcheck\s+slices?\b|\bslices?\b/i

const OWN_JOB_MESSAGE =
  "a permission need is for what only the person can allow, never for QualityLayer's own work (a qualitylayer command or check): the person has nothing to allow there. Fix a refused check in the code and rerun; QualityLayer never auto-commits."

/** Where a secret goes in this worktree: the place the project already uses, else `.env.local`. */
export async function secretPlace(
  ctx: Ctx,
  root: string,
): Promise<{ place: string; ignored: boolean }> {
  const candidates = [".env.local", ".env.development.local", ".dev.vars", ".envrc", ".env"]
  let place = ".env.local"
  for (const name of candidates) {
    if (await ctx.fs.exists(join(root, name))) {
      place = name
      break
    }
  }
  const check = await ctx.git.run(root, ["check-ignore", "-q", place])
  return { place, ignored: check.code === 0 }
}

/** The steps a kind takes when the agent named none: at most two, in plain words. */
export function defaultSteps(
  kind: NeedKind,
  check: string | null,
  place: string | null,
  ignored: boolean,
): string[] {
  if (kind === "secret") {
    const where = place ?? ".env.local"
    return [
      `Add it to \`${where}\` in this worktree${check !== null ? ` as \`${check}=…\`` : ""}.${ignored ? " Git ignores that file." : ""}`,
    ]
  }
  if (kind === "login") return ["Sign in where the agent's command runs, in your own terminal."]
  if (kind === "account" || kind === "service")
    return ["Make it, then say where it is in the note below, without any key."]
  return ["Allow it in the agent's window, or in its settings."]
}

/** The first sentence is what is needed; the rest is why. */
function split(words: string): { what: string; why: string } {
  const flat = words.replace(/\s+/g, " ").trim()
  for (let i = 1; i + 2 < flat.length; i++) {
    if (".!?".includes(flat.charAt(i)) && flat.charAt(i + 1) === " ") {
      return { what: flat.slice(0, i + 1).replace(/[.]$/, ""), why: flat.slice(i + 2) }
    }
  }
  return { what: flat.replace(/[.]$/, ""), why: "" }
}

export type ValidatedNeedInput = {
  /** The number it was given; null takes the next one. */
  id: string | null
  kind: NeedKind
  what: string
  why: string
  check: string | null
}

function needInputProblem(
  id: string | null,
  kind: NeedKind,
  what: string,
  input: NeedInput,
): string | null {
  if (input.for !== undefined && id === null) return `--for is a need's number (not "${input.for}")`
  if (!NEED_KINDS.includes(kind)) return `--kind is one of ${NEED_KINDS.join(", ")}`
  if (what === "") return 'say what is needed and why: need "<what>. <why>"'
  if (looksLikeKey(input.words)) return "a need never carries a key: name it, never paste it"
  return kind === "permission" && OWN_JOB.test(input.words) ? OWN_JOB_MESSAGE : null
}

export function validateNeedInput(input: NeedInput): Result<ValidatedNeedInput> {
  const id = input.for === undefined ? null : parseNeedTaskId(input.for)
  const kind = (input.kind ?? "secret") as NeedKind
  const { what, why } = split(input.words)
  const problem = needInputProblem(id, kind, what, input)
  if (problem !== null) return err({ code: "bad_args", message: problem })
  return ok({ id, kind, what, why, check: input.check?.trim() || null })
}
