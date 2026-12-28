// The open factory once its definition is there: the Studio's tabs are drawn from this.
import type { FactorySpec, FactoryTeammateReadiness } from "../../../factory-contracts.ts"
import type { Studio } from "./use-studio.ts"

export type LoadedFactory = {
  /** As it is in the repository, with its mistakes. */
  spec: FactorySpec
  /** As the repository has it, or had it before a mistake kept it from being read. */
  savedSpec: FactorySpec
  /** As the page draws it: the agent's draft, or the person's unsaved edits. */
  shownSpec: FactorySpec
  readiness: FactoryTeammateReadiness
}

export function loadedFactory({ detail, savedSpec, shownSpec }: Studio): LoadedFactory | null {
  const { spec, readiness } = detail
  return spec && savedSpec && shownSpec && readiness
    ? { spec, savedSpec, shownSpec, readiness }
    : null
}
