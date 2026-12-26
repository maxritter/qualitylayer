import type { FactoryDiagnostic } from "../../../factory-contracts.ts"
import type { ComponentReferenceSite } from "../components/expand.ts"
import type { Fields } from "../document-values.ts"
import type { FlatStage, LoadedFactoryTree } from "./tree.ts"

/** What the QualityLayer cross-file rules read, and where they report. */
export type RuleContext = {
  model: LoadedFactoryTree
  stages: readonly FlatStage[]
  stageKeys: ReadonlySet<string>
  /** The worker that builds the change. */
  foreman: string | undefined
  /** The factory's own x-qualitylayer block, and the parts of it that others refer to. */
  root: Fields
  params: Fields
  suites: Fields
  reviews: Fields
  kind: string
  out: FactoryDiagnostic[]
  componentSites: ComponentReferenceSite[]
}
