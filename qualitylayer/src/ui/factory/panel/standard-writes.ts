// Standard's changes that wait for the server: what each one says, what the panel shows meanwhile, and
// what a repository keeps for itself.
import { ownValue } from "../../../core/own-value.ts"
import type { FactorySpec } from "../../../factory-contracts.ts"
import type { StandardDefaultsState } from "../../api-factories.ts"
import { changedKeys, visibleParameter } from "../standard-config.ts"
import { asTasksGet } from "./approvals.ts"
import type { ParamPatch } from "./panel-values.ts"

/** A value for each key, `null` where it is taken back; without any key, everything is. */
export type Write = Readonly<Record<string, ParamPatch[string] | null>>
/** `at` names whose values it changes: the person's, or a repository's. */
export type Change = { at: string; row: string; write: Write }
export type RefusedChange = Change & { message: string }

export const takesAllBack = (write: Write): boolean => Object.keys(write).length === 0

/** The values with the waiting changes made, one after the other. */
export function withChanges(
  values: Readonly<ParamPatch>,
  changes: readonly Change[],
  under: Readonly<ParamPatch>,
): ParamPatch {
  let next: ParamPatch = { ...values }
  for (const { write } of changes) {
    if (takesAllBack(write)) next = { ...next, ...under }
    for (const [id, value] of Object.entries(write)) {
      const shown = value ?? under[id]
      if (shown !== undefined) next[id] = shown
    }
  }
  return next
}

/** The keys a repository has a value of its own for, also where it is the same as yours. */
function ownKeys(state: StandardDefaultsState, changes: readonly Change[]): string[] {
  let own: ParamPatch = { ...state.parameters }
  for (const { write } of changes) {
    if (takesAllBack(write)) own = {}
    for (const [id, value] of Object.entries(write)) {
      if (value === null) delete own[id]
      else own[id] = value
    }
  }
  return Object.keys(asTasksGet(own))
}

/** What a Reset can take back: every value that differs, and every one a repository set itself. */
export function settable(
  { values, base, spec }: { values: ParamPatch; base: ParamPatch; spec: FactorySpec },
  repository: { state: StandardDefaultsState; changes: readonly Change[] } | null,
): ReadonlySet<string> {
  const own = repository ? ownKeys(repository.state, repository.changes) : []
  const shown = own.filter((id) => {
    const def = ownValue(spec.parameters, id)
    return def !== undefined && visibleParameter(def)
  })
  return new Set([...changedKeys(values, base, spec), ...shown])
}

/** A newer change of the same row or value settles an earlier refusal. */
export const stillRefused = (refused: readonly RefusedChange[], next: Change): RefusedChange[] =>
  refused.filter(({ at, row, write }) => {
    if (at !== next.at) return true
    if (takesAllBack(next.write) || row === next.row) return false
    return !Object.keys(write).some((id) => Object.hasOwn(next.write, id))
  })
