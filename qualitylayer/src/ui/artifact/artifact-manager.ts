import type { Api, ArtifactWhere } from "../api.ts"

/** The page an artifact's parts work on, and who hears of a change. */
export type ArtifactManager = {
  api: Api
  where: ArtifactWhere
  file: string
  readOnly: boolean
  /** A lasting artifact that is archived or whose pages are the project's own source: nothing here writes it. */
  fixed?: boolean
  archived?: boolean
  /** The old path can disappear from the live list before Rename returns its new path. */
  onRenaming?: (pending: boolean) => void
  onChanged: (file: string, deleted?: boolean) => void
}
