// What Git knows of a factory in a repository, in the panel's words: saving and committing are two steps.
import type { FactoryGitVisibility } from "../../../factory-contracts.ts"

export type GitLine = { words: string; ignored: boolean }

/** Whether the folder is in Git at all, or only on this computer. */
export const inGit = ({ overall, files }: FactoryGitVisibility): boolean =>
  (overall === "committed" || overall === "pushed" || overall === "uncommitted") &&
  !files.some(isNew)

const isNew = ({ relPath, state }: FactoryGitVisibility["files"][number]): boolean =>
  relPath.endsWith("factory.yaml") && (state === "untracked" || state === "staged")

/** What is left to do so everyone gets the factory; null once it is committed. */
export function gitLine({ overall, files }: FactoryGitVisibility): GitLine | null {
  if (overall === "ignored")
    return { words: "Git ignores this factory. Only you have it.", ignored: true }
  if (overall !== "uncommitted") return null
  return files.some(isNew)
    ? { words: "Saved, but new to Git. Add and commit it.", ignored: false }
    : { words: "Saved. Not committed yet.", ignored: false }
}
