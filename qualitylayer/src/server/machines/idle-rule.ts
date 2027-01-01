/**
 * When a server with nothing to do may stop. A computer nobody added as a machine keeps the rule it
 * always had: no page, no attached terminal, no recent activity, no open gate, no waiting
 * automation. A computer that carries the mark of a served machine (`served.ts`) also stays while
 * work goes on that nobody there is looking at: a running session, a resume planned after a usage
 * limit, a watched pull request. The mark is read at every check.
 */

import type { RunRecord } from "../../core/run/contracts.ts"
import { identityState, listRuns } from "../../core/run/registry.ts"

type Read<T> = () => T | Promise<T>

export interface IdleReads {
  /** Pages attached to the event stream. */
  pages: Read<number>
  /** Terminal windows attached to a session. */
  terminals: Read<number>
  sinceActivityMs: Read<number>
  idleMs: number
  openGate: Read<boolean>
  automationWaiting: Read<boolean>
  /** Whether a locally enabled inbound factory automation is scheduled on this computer. */
  inboundAutomationActive?: Read<boolean>
  /** Whether another computer added this one as a machine. */
  served: Read<boolean>
  sessionRunning: Read<boolean>
  resumePlanned: Read<boolean>
  pullRequestWatched: Read<boolean>
}

/** A read that fails is a reason to stay: the server never stops on something it could not see. */
const holds = async (read: Read<boolean>): Promise<boolean> => {
  try {
    return await read()
  } catch {
    return true
  }
}

const inUse = async (reads: IdleReads): Promise<boolean> =>
  (await reads.pages()) > 0 ||
  (await reads.terminals()) > 0 ||
  (await reads.sinceActivityMs()) < reads.idleMs

/** Work a served machine stays up for; a computer without the mark is not asked. */
const servedWork = async (reads: IdleReads): Promise<boolean> =>
  (await holds(reads.served)) &&
  ((await holds(reads.sessionRunning)) ||
    (await holds(reads.resumePlanned)) ||
    (await holds(reads.pullRequestWatched)))

/** True when nothing keeps the server: asked from the cheapest reason to the dearest. */
export async function mayStop(reads: IdleReads): Promise<boolean> {
  if (await inUse(reads)) return false
  if (await holds(reads.openGate)) return false
  if (await holds(reads.automationWaiting)) return false
  if (reads.inboundAutomationActive && (await holds(reads.inboundAutomationActive))) return false
  return !(await servedWork(reads))
}

/** A session whose host is gone does nothing, whatever its record still says. */
export const hostMayLive = ({ host }: RunRecord): boolean =>
  host === undefined || identityState(host) !== "dead"

/** Whether a session this computer hosts is running: its record says so and its host is not gone. */
export function hostedSessionRunning(home: string): boolean {
  return listRuns(home).some(
    (run) => (run.status === "running" || run.status === "starting") && hostMayLive(run),
  )
}
