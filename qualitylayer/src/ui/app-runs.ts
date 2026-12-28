import type { FactoryRef } from "../factory-contracts.ts"
import type { ArtifactFeedbackAddress } from "./artifact/feedback-api.ts"
import type { Route } from "./hooks.ts"
import type { RunWindow } from "./run-context.tsx"

function matchesArtifactPurpose(run: RunWindow, address: ArtifactFeedbackAddress): boolean {
  if (run.pendingFresh || run.purpose?.kind !== "artifact") return false
  return (
    run.purpose.scope === address.scope &&
    run.purpose.id === address.id &&
    run.purpose.file === address.file
  )
}

function matchesFactoryPurpose({ purpose, pendingFresh }: RunWindow, factory: FactoryRef): boolean {
  if (pendingFresh || purpose.kind !== "factory") return false
  return (
    purpose.project === factory.projectId &&
    purpose.checkout === factory.checkoutId &&
    purpose.factory === factory.factoryId
  )
}

export const isLiveRun = (run: Pick<RunWindow, "status">): boolean =>
  ["starting", "running", "stopping"].includes(run.status)

function compareRunsNewest(a: RunWindow, b: RunWindow): number {
  const activeDiff = Number(isLiveRun(b)) - Number(isLiveRun(a))
  if (activeDiff !== 0) return activeDiff
  const startedDiff = (Date.parse(b.startedAt) || 0) - (Date.parse(a.startedAt) || 0)
  if (startedDiff !== 0) return startedDiff
  return b.generation - a.generation || b.id.localeCompare(a.id)
}

export function artifactRunFor(
  runs: readonly RunWindow[],
  address: ArtifactFeedbackAddress | null,
) {
  if (!address) return null
  return (
    [...runs].filter((run) => matchesArtifactPurpose(run, address)).sort(compareRunsNewest)[0] ??
    null
  )
}

/** The newest session that changes this factory's draft. */
export function factoryRunFor(
  runs: readonly RunWindow[],
  factory: FactoryRef,
): RunWindow | undefined {
  return runs.filter((run) => matchesFactoryPurpose(run, factory)).sort(compareRunsNewest)[0]
}

function matchesShellContext(
  run: RunWindow,
  route: Route,
  standaloneArtifactAddress: ArtifactFeedbackAddress | null,
): boolean {
  if (run.pendingFresh || run.purpose.kind !== "terminal" || !run.purpose.context) return false
  const context = run.purpose.context
  if (standaloneArtifactAddress) {
    return (
      context.kind === "artifact" &&
      context.scope === standaloneArtifactAddress.scope &&
      context.id === standaloneArtifactAddress.id &&
      context.file === standaloneArtifactAddress.file
    )
  }
  return route.view === "task" && context.kind === "task" && context.task === route.id
}

export function shellRunFor(
  runs: readonly RunWindow[],
  route: Route,
  standaloneArtifactAddress: ArtifactFeedbackAddress | null,
): RunWindow | undefined {
  return runs
    .filter((run) => matchesShellContext(run, route, standaloneArtifactAddress))
    .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))[0]
}
