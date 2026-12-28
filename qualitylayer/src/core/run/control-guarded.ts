import type { Ctx } from "../../ctx.ts"
import { acceptedStopSequence, acceptedTurnBoundary, permissionChangeBoundary } from "./bind.ts"
import type { RunRecord } from "./contracts.ts"
import { releaseRunLeases } from "./lease.ts"
import { readHost, readRun } from "./registry.ts"
import { connectOrRevive } from "./settle.ts"

function boundarySequence(run: RunRecord, permissionPause: boolean): number | undefined {
  return permissionPause ? run.runEvents?.at(-1)?.sequence : acceptedStopSequence(run)
}

function boundaryStillValid(run: RunRecord, permissionPause: boolean): boolean {
  return permissionPause ? permissionChangeBoundary(run) : acceptedTurnBoundary(run)
}

function assertRestartBoundaryUnchanged(
  ctx: Ctx,
  run: RunRecord,
  permissionPause: boolean,
): number | undefined {
  const current = readRun(ctx.home, run.id)
  const sequence = boundarySequence(run, permissionPause)
  const sameRun =
    current !== null &&
    current.generation === run.generation &&
    current.status === "running" &&
    current.nativeSession === run.nativeSession
  const sameBoundary =
    sameRun &&
    boundaryStillValid(current, permissionPause) &&
    boundarySequence(current, permissionPause) === sequence
  if (!sameBoundary)
    throw new Error("The turn changed before Restart. Stop it, then choose Continue here.")
  return sequence
}

async function waitForGuardedStop(
  ctx: Ctx,
  run: RunRecord,
  sequence: number,
  permissionPause: boolean,
  getRefused: () => string | undefined,
): Promise<RunRecord> {
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    const refused = getRefused()
    if (refused) throw new Error(refused)
    const current = readRun(ctx.home, run.id)
    const host = readHost(ctx.home, run.id)
    if (current?.status === "stopped" && host?.cleanup?.complete) {
      if (current.guardedRestart?.sequence !== sequence || current.guardedRestart.valid !== true)
        throw new Error(
          "Activity changed after Restart was reserved. The run is stopped: choose Continue here.",
        )
      try {
        await releaseRunLeases(ctx, run.id, run.generation)
        return current
      } catch {
        /* final host exit */
      }
    }
    if (current?.status === "running" && !boundaryStillValid(current, permissionPause))
      throw new Error("The turn changed before Restart. Stop it, then choose Continue here.")
    await Bun.sleep(25)
  }
  throw new Error("Restart did not finish owned-process cleanup; its lease remains held")
}

export async function guardedRestartStop(
  ctx: Ctx,
  run: RunRecord,
  permissionInputAt?: number,
): Promise<RunRecord> {
  const permissionPause = permissionInputAt !== undefined
  const sequence = assertRestartBoundaryUnchanged(ctx, run, permissionPause)
  const connection = await connectOrRevive(ctx.home, run.id)
  try {
    if (connection.ready.guardedRestart !== true || !sequence)
      throw new Error("This host cannot guard Restart. Stop it, then choose Continue here.")
    let refused: string | undefined
    connection.onFrame((frame) => {
      if (frame.type === "error") refused = frame.message
    })
    if (permissionPause && connection.ready.permissionRestart !== true)
      throw new Error(
        "This host cannot apply permission changes at a native prompt. Stop it, then choose Continue here.",
      )
    connection.send({
      type: "restart",
      generation: run.generation,
      sequence,
      ...(permissionPause
        ? {
            permission: {
              nativeSession: run.nativeSession ?? "",
              inputAt: permissionInputAt ?? 0,
            },
          }
        : {}),
    })
    return await waitForGuardedStop(ctx, run, sequence, permissionPause, () => refused)
  } finally {
    connection.close()
  }
}

/** Reuse the host-side idle reservation for a fresh run, without resuming the old identity. */
export const stopRunAtBoundary = (ctx: Ctx, run: RunRecord): Promise<RunRecord> =>
  guardedRestartStop(ctx, run)
