// Everything the panel beside the drawing needs of the open factory.

import type {
  ComponentBrowserApi,
  ComponentDescriptor,
  ComponentGrant,
  ComponentScope,
  FactoryRunRow,
  FactorySpec,
  FactoryTeammateReadiness,
  MemoryStagePolicy,
} from "../../../factory-contracts.ts"
import type { AskSettings } from "../FactoryAsk.tsx"
import type { PanelValues } from "./panel-values.ts"

/** Where the values stand and who can change them. */
export type PanelKind = "standard" | "builtin" | "own"

/** The repositories Standard can have values of its own for. */
export type RepositoryScope = {
  repositories: readonly { id: string; name: string }[]
  /** The repository the values are for; empty for every one of them. */
  chosen: string
  /** The name of the factory a repository starts its tasks with. */
  uses: (repositoryId: string) => { standard: boolean; name: string }
  onChoose: (repositoryId: string) => void
}

/** What only a factory in a repository can do: its file is edited, saved, and shared through Git. */
export type OwnFile = {
  repository: string
  /** How many settings the unsaved text changes. */
  unsaved: number
  /** The unsaved text also has edits no row shows: typed in the YAML. */
  typed: boolean
  /** The YAML is open beside the panel, with its own Save and Discard. */
  inYaml: boolean
  /** An agent takes the unsaved text over. */
  rests: boolean
  saving: boolean
  problem: string | null
  save: () => void
  discard: () => void
  /** What the file says, where the unsaved text says something else. */
  memoryBefore: (stageId: string) => MemoryStagePolicy | undefined
  setMemory: (stageId: string, policy: MemoryStagePolicy) => void
  /** A stage's page is taken out in the unsaved text. */
  pageRemoved: (stageId: string) => boolean
  setPage: (stageId: string, stays: boolean) => void
}

export type PanelModel = {
  kind: PanelKind
  spec: FactorySpec
  values: PanelValues
  readiness: FactoryTeammateReadiness
  /** What a preview factory has not proven yet, in one sentence. */
  preview?: string
  runs: readonly FactoryRunRow[]
  scope?: RepositoryScope
  own?: OwnFile
  /** The definition on disk cannot be read; the panel shows the last one that could. */
  broken: { words: string; at: string; open: () => void } | null
  /** An agent works on the factory, or its draft waits: values rest until then. */
  agentHolds: boolean
  settings: AskSettings
  /** Saves a setting of this computer; without it nobody can change one here. */
  onSettings: ((patch: unknown) => Promise<void>) | null
  components: readonly ComponentDescriptor[]
  consent: {
    componentsApi: ComponentBrowserApi
    scope: ComponentScope
    grantsEpoch: number
    onGrantsUpdated: (nextEpoch: number, grant?: ComponentGrant) => void
  }
  readText: (relPath: string) => Promise<string>
  onStage: (stageId: string | null) => void
  onRuns: (stageId?: string) => void
  onFile: (relPath: string) => void
  onNewBlock: () => void
  onCopy: () => void
  /** Takes the line that hides the factory out of .gitignore. */
  onUnignore: () => Promise<void>
}
