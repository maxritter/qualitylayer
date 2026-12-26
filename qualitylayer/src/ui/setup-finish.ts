// What Open and a first task do in Setup: save the answers, install what is missing, then go on.

import type { NativeAgent } from "../core/agents/ids.ts"
import { api as appApi } from "./api.ts"
import type { SetupRefusal } from "./api-endpoints.ts"
import { ApiError } from "./http.ts"
import type { ProjectTarget } from "./ProjectPicker.tsx"
import type { SetupPageApi } from "./Setup.tsx"
import type { SetupPrompts } from "./setup-flow.ts"
import { type ProblemView, words } from "./setup-parts.tsx"
import { advance, type SetupProgress, STARTED } from "./setup-progress.ts"

/** A cause as the person reads it: the server's plain words, or a plain sentence over the raw ones. */
export function problemOf(cause: unknown, fallback: string): ProblemView {
  if (cause instanceof ApiError) {
    const said = cause.detail as Partial<SetupRefusal> | undefined
    if (said && typeof said === "object" && ("move" in said || "detail" in said))
      return { title: cause.message, move: said.move ?? null, detail: said.detail ?? null }
    return { title: fallback, move: "Try again.", detail: cause.message }
  }
  // A request that never reached the App (fetch's TypeError): the browser's words go to Details.
  if (cause instanceof TypeError)
    return {
      title: fallback,
      move: "Check that QualityLayer is still open, then try again.",
      detail: cause.message,
    }
  return { title: words(cause), move: null, detail: null }
}

export type SetupAnswers = {
  api: SetupPageApi
  name: string
  nameDirty: React.RefObject<boolean>
  savedName: React.RefObject<string>
  /** The answer to Setup's permission question; null when it was not asked. */
  prompts: SetupPrompts | null
}

/** Save what the person answered, before the install: it sets up the agents by their choice. */
async function saveAnswers(opts: SetupAnswers): Promise<void> {
  const trimmed = opts.name.trim()
  if (opts.nameDirty.current && trimmed.length > 80)
    throw new Error("Use 80 characters or fewer for your name.")
  const renamed = opts.nameDirty.current && trimmed !== opts.savedName.current
  if (renamed || opts.prompts !== null)
    await (opts.api.putConfig ?? appApi.putConfig)({
      ...(renamed ? { profile: { name: trimmed } } : {}),
      ...(opts.prompts !== null ? { perm: opts.prompts } : {}),
    })
  if (renamed) {
    opts.savedName.current = trimmed
    opts.nameDirty.current = false
  }
}

export async function runSetupFinish(
  opts: SetupAnswers & {
    install: boolean
    reload: () => void
    setProgress: React.Dispatch<React.SetStateAction<SetupProgress | null>>
    leave: () => Promise<void>
  },
): Promise<void> {
  await saveAnswers(opts)
  // Already installed, or a command line that cannot install: the App opens as it is.
  if (!opts.install) {
    await opts.leave()
    return
  }
  opts.setProgress(STARTED)
  try {
    await opts.api.finish((_step, milestone) =>
      opts.setProgress((now) => (now === null ? now : advance(now, milestone))),
    )
  } catch (cause) {
    opts.setProgress((now) => (now === null ? now : { ...now, phase: "failed" }))
    throw cause
  }
  opts.setProgress((now) => ({ ...(now ?? STARTED), phase: "opening" }))
  opts.reload()
  try {
    await opts.leave()
  } catch (cause) {
    // Setup itself is done: back to its choices, with what stopped the next step.
    opts.setProgress(null)
    throw cause
  }
}

export async function runGuidedStart(opts: {
  api: SetupPageApi
  projectPath: string
  readyAgent: NativeAgent
  onStartTask: (target: ProjectTarget, agent: NativeAgent) => void
}): Promise<void> {
  if (!opts.api.projectFolder || !opts.api.chooseProjectFolder) return
  const folder = await opts.api.projectFolder(opts.projectPath.trim())
  if (!folder.checkout) throw new Error("That folder has no Git repository.")
  const target = await opts.api.chooseProjectFolder(folder.checkout)
  opts.onStartTask(target, opts.readyAgent)
}
