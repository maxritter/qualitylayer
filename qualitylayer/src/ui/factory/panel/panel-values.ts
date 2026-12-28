// The values of a factory's settings as the panel needs them, whoever keeps them: this computer for
// Standard, factory.yaml for a factory of one's own, nobody for a built-in one.
import type { FactorySpec } from "../../../factory-contracts.ts"
import { type ParamValue, paramValues } from "../standard-config.ts"

/** The row of a reset of more than one: its refusal shows at the panel's end. */
export const ALL_ROWS = "*"

export type ParamPatch = Record<string, ParamValue>

export type PanelValues = {
  values: Readonly<ParamPatch>
  /** What `values` is compared with: the built-in values, yours, or those saved in the file. */
  base: Readonly<ParamPatch>
  changed: ReadonlySet<string>
  /** Whether a value can be changed here now. */
  writes: boolean
  /** A change is on its way. */
  saving: boolean
  /** Grows once every change made so far is stored. */
  saved: number
  /** The changes that did not go through, each with its row. */
  refused: readonly { row: string; message: string }[]
  loadError: string | null
  reload: () => void
  retry: (row: string) => void
  choose: (id: string, value: ParamValue) => void
  reset: (row: string, ids: readonly string[]) => void
  resetAll: () => void
}

const nothing = () => undefined

/** Values nobody can change here. */
export function fixedValues(spec: FactorySpec): PanelValues {
  const values = paramValues(spec)
  return {
    values,
    base: values,
    changed: new Set(),
    writes: false,
    saving: false,
    saved: 0,
    refused: [],
    loadError: null,
    reload: nothing,
    retry: nothing,
    choose: nothing,
    reset: nothing,
    resetAll: nothing,
  }
}
