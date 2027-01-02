// What the person does with a version: use it again, or join older artifacts to this one, each with its Undo.

import { toast } from "sonner"
import type { ArtifactMutation } from "../../core/artifact/workspace.ts"
import type { ArtifactManager } from "./artifact-manager.ts"
import { noteSeenVersion } from "./seen-versions.ts"

const problem = (cause: unknown) =>
  toast.error(cause instanceof Error ? cause.message : "That did not work. Try again.")

/** One change of the artifact against the page as it is now. */
async function change(
  { api, where, file, onChanged }: ArtifactManager,
  onMade: (revision: string) => void,
  make: (expected: string) => ArtifactMutation,
) {
  if (!api.artifactSource || !api.artifactMutate) throw new Error("Open this page on its computer.")
  const { revision } = await api.artifactSource(where, file)
  const done = await api.artifactMutate(where, file, make(revision))
  onMade(done.revision)
  onChanged(file)
  return done.made
}

/** "Use this version" and joining, each with its Undo. */
export function useActions({
  manager,
  onMade,
  key,
  idOf,
  reset,
  reload,
}: {
  manager: ArtifactManager | undefined
  onMade: (revision: string) => void
  key: string
  idOf: (version: number) => string | undefined
  reset: () => void
  reload: () => void
}) {
  const act = async (run: (on: ArtifactManager) => Promise<unknown>) => {
    try {
      if (manager) await run(manager)
      reset()
      reload()
    } catch (cause) {
      problem(cause)
    }
  }
  /** Undo takes back what this click made, `id`, and nothing that came after it. */
  const undo = (
    words: string,
    description: string,
    it: { action: "undoRestore" | "part"; id?: string },
  ) => {
    const back = () => void act((on) => change(on, onMade, (expected) => ({ ...it, expected })))
    toast.success(words, { description, action: { label: "Undo", onClick: back } })
  }
  return {
    use: (version: number) =>
      act(async (on) => {
        const id = idOf(version)
        if (id === undefined) throw new Error("That version is no longer kept.")
        const row = await change(on, onMade, (expected) => ({ action: "restore", id, expected }))
        const list = (await on.api.artifactVersions?.(on.where, on.file)) ?? []
        const made = (list.find((each) => each.id === row) ?? list[0])?.version ?? 0
        noteSeenVersion(key, made)
        const words = `Version ${version} is now version ${made}`
        const back = { action: "undoRestore" as const, ...(row ? { id: row } : {}) }
        undo(words, `Versions 1 to ${made - 1} are still there.`, back)
      }),
    join: (older: string[], own: number) =>
      act(async (on) => {
        const id = await change(on, onMade, (expected) => ({ action: "join", older, expected }))
        noteSeenVersion(key, own)
        const back = { action: "part" as const, ...(id ? { id } : {}) }
        undo("Joined", `This page is now version ${own}.`, back)
      }),
  }
}
