import { useEffect, useRef, useState } from "react"
import type { ContextDraftTarget } from "../agent-window/conversation/context-draft.ts"
import {
  contextLaunchOwner,
  handoffContextDraftToRun,
} from "../agent-window/conversation/context-draft-store.ts"
import type { RetainedDrafts } from "../agent-window/conversation/draft-handoff.ts"
import { useOptionalRuns } from "../run-context.tsx"
import type { AgentLaunchValue } from "./AgentLaunchFields.tsx"
import {
  ArtifactNativeLaunch,
  type ArtifactLaunchSource as Source,
} from "./artifact-native-launch.ts"

const failureMessage = (cause: unknown, fallback: string) =>
  cause instanceof Error ? cause.message : fallback

async function outsideRequest(source: Source, request: string, revision?: string) {
  const context = await source.contextApi.context(source.address)
  if (!source.mounted.current) return
  if (!context.prompt) throw new Error("Refresh the artifact to read its current source.")
  if (revision && revision !== context.revision)
    throw new Error("The artifact changed. Select the place again. Your request is kept.")
  return {
    folder: context.folder,
    prompt: `Using QualityLayer, update this artifact: ${request.trim()}\n\n${context.prompt}`,
  }
}

export function useArtifactNativeLaunch(
  source: Source,
  choice: AgentLaunchValue,
  onStarted?: () => void,
  target?: ContextDraftTarget,
) {
  const runs = useOptionalRuns()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string>()
  const attempt = useRef<ArtifactNativeLaunch | null>(null)
  attempt.current ??= new ArtifactNativeLaunch()
  const owner = contextLaunchOwner(target)
  const launched = owner
    ? runs?.runs.find((run) => run.id === owner.run && run.generation === owner.generation)
    : undefined
  useEffect(() => {
    if (!target || !launched) return
    handoffContextDraftToRun(target, launched)
    if (launched.status === "failed")
      setProblem(launched.error ?? "The artifact agent could not start.")
  }, [target, launched])
  const start = async (request: string, pending?: RetainedDrafts, target?: ContextDraftTarget) => {
    if (source.mutex.current) return
    source.mutex.current = true
    setBusy(true)
    setProblem(undefined)
    try {
      const run = await attempt.current?.start(
        source,
        choice,
        { request, pending, target },
        runs ?? undefined,
      )
      if (run && source.mounted.current) onStarted?.()
    } catch (cause) {
      setProblem(failureMessage(cause, "The artifact agent could not start."))
    } finally {
      source.mutex.current = false
      setBusy(false)
    }
  }
  return { busy, problem, start }
}

export function useArtifactOutsideCopy(source: Source) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string>()
  const [command, setCommand] = useState<string>()
  const [folder, setFolder] = useState<string>()
  const [copied, setCopied] = useState(false)
  const clear = () => {
    setCopied(false)
    setCommand(undefined)
  }
  const copy = async (request: string, revision?: string) => {
    if (source.mutex.current || !request.trim()) return
    source.mutex.current = true
    setBusy(true)
    setProblem(undefined)
    setCopied(false)
    try {
      const prepared = await outsideRequest(source, request, revision)
      if (!prepared) return
      setFolder(prepared.folder)
      setCommand(prepared.prompt)
      await navigator.clipboard.writeText(prepared.prompt)
      setCopied(true)
    } catch (cause) {
      setProblem(failureMessage(cause, "The request could not be copied."))
    } finally {
      source.mutex.current = false
      setBusy(false)
    }
  }
  return { busy, problem, command, folder, copied, clear, copy }
}
