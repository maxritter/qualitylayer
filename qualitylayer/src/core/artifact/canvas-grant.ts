import type { RunEvent, RunRecord } from "../run/contracts.ts"
import { sameCanvas } from "./canvas-assignment.ts"
import type { CanvasAddress, CanvasAssignment } from "./canvas-assignment-types.ts"

const FIFTEEN_MINUTES = 15 * 60 * 1000

export function canEditCanvas(
  turn: CanvasAddress & { open: boolean; at: number },
  target: CanvasAddress,
  now: number,
) {
  return turn.open && turn.at <= now && now - turn.at < FIFTEEN_MINUTES && sameCanvas(turn, target)
}

export function runOwnsCanvas(run: RunRecord, target: CanvasAddress): boolean {
  const binding = run.artifactBinding?.address
  if (binding)
    return sameCanvas({ scope: binding.scope, owner: binding.id, file: binding.file }, target)
  const owner = run.task ?? (run.purpose.kind === "task" ? run.purpose.task : undefined)
  return target.scope === "task" && owner === target.owner
}

/** The assignment was given in the run's last prompt, in the session that still has the run. */
const isLatestGrant = (grant: CanvasAssignment, run: RunRecord) =>
  grant.generation === run.generation &&
  grant.session === run.nativeSession &&
  grant.sequence === run.lastPrompt?.sequence

const endsTurn = ({ event, interrupted }: RunEvent) =>
  event === "Stop" || event === "SessionEnd" || interrupted

const isLaterInSession = (event: RunEvent, grant: CanvasAssignment) =>
  event.generation === grant.generation &&
  event.nativeSession === grant.session &&
  event.sequence > grant.sequence

export function activeCanvasAssignment(
  run: RunRecord,
  target: CanvasAddress,
  now: number,
): CanvasAssignment | undefined {
  const grant = run.canvasAssignment
  if (!grant || !isLatestGrant(grant, run) || !runOwnsCanvas(run, target)) return undefined
  const stopped = run.runEvents?.some(
    (event) => event.lead && isLaterInSession(event, grant) && endsTurn(event),
  )
  return canEditCanvas({ ...grant, open: !stopped }, target, now) ? grant : undefined
}
