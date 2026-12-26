// The open factory once its definition is there: the Studio's tabs are drawn from this.
import type { FactorySpec, FactoryTeammateReadiness } from "../../../factory-contracts.ts"
import type { Studio } from "./use-studio.ts"

export type LoadedFactory = {
  /** As it is in the repository. */
  spec: FactorySpec
  /** As the page draws it: the agent's draft while there is one. */
  shownSpec: FactorySpec
  readiness: FactoryTeammateReadiness
}

export function loadedFactory({ detail, shownSpec }: Studio): LoadedFactory | null {
  const { spec, readiness } = detail
  return spec && shownSpec && readiness ? { spec, shownSpec, readiness } : null
}
