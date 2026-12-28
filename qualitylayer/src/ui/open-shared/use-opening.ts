// Doing what the person chose in Open shared: one thing at a time, and why it did not work.

import { useState } from "react"
import type { KnownShare, OpenedShare, OpenShared } from "../../core/share/types.ts"
import { shareProblem } from "../share-words.ts"
import { overCopy } from "./copies.ts"
import type { OpenSharedApi } from "./use-reading.ts"

const LATE = "Opening it took too long. Try again."

export function useOpening(
  api: OpenSharedApi,
  ticket: string,
  onOpened: (opened: OpenedShare) => void,
) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  /** Runs `work`; the dialog goes when it worked, so only a failure frees the button again. */
  const run = async (work: () => Promise<void>) => {
    setBusy(true)
    setProblem(null)
    try {
      await work()
    } catch (cause) {
      setProblem(shareProblem(cause, LATE))
      setBusy(false)
    }
  }
  const open = async (
    project: string | undefined,
    as: OpenShared["as"],
    copy: KnownShare | undefined,
  ) => {
    if (project === undefined) return
    const over = copy ? { over: overCopy(copy) } : {}
    await run(async () => onOpened(await api.open({ ticket, project, as, ...over })))
  }
  return { busy, problem, run, open }
}

export type Opening = ReturnType<typeof useOpening>
