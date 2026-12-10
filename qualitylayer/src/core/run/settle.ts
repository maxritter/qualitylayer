import { existsSync } from "node:fs"
import type { HostRecord, ProcessIdentity, RunRecord } from "./contracts.ts"
import {
  activeRun,
  connectHost,
  type HostConnection,
  identityState,
  readHost,
  readRun,
  reconcileRuns,
  signalOwned,
} from "./registry.ts"

/** The run's recorded host process, or the identity its host record wrote for itself. */
function hostWitness(run: RunRecord, host: HostRecord | null): ProcessIdentity | undefined {
  if (run.host) return run.host
  if (!host) return undefined
  return {
    pid: host.pid,
    processStart: host.processStart,
    pidDomain: host.pidDomain,
    knownBy: "host",
  }
}

/**
 * Connect to a run's host. When its socket file is gone (a /tmp cleanup) but the recorded host of
 * this generation is verified alive and can listen again, ask it to and connect once more. A host
 * that cannot (Windows, or one started before it could) is never signalled.
 */
export async function connectOrRevive(
  home: string,
  id: string,
  timeoutMs?: number,
): Promise<HostConnection> {
  try {
    return await connectHost(home, id, timeoutMs)
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== "ENOENT") throw cause
    const host = readHost(home, id)
    const run = readRun(home, id)
    if (!host?.socketRevive || !run || host.generation !== run.generation) throw cause
    const witness = hostWitness(run, host)
    if (witness?.pid !== host.pid || existsSync(host.socket)) throw cause
    if (!signalOwned(witness, "SIGUSR2")) throw cause
    const deadline = Date.now() + 1000
    while (!existsSync(host.socket) && Date.now() < deadline) await Bun.sleep(20)
    return await connectHost(home, id, timeoutMs)
  }
}

/**
 * A host that died with its machine leaves a run that still says running, with no socket to reach.
 * When the recorded host of this generation is provably gone, finish its cleanup so the run reads
 * as ended and can be resumed: no window, Stop or Resume is left facing a connection that can never
 * succeed. A live or unverified host, or a start whose starter still lives, is never touched.
 */
async function signalAndWaitDead(
  identity: ProcessIdentity,
  signal: NodeJS.Signals,
  waitMs: number,
): Promise<boolean> {
  try {
    signalOwned(identity, signal)
  } catch {
    return identityState(identity) !== "live"
  }
  const deadline = Date.now() + waitMs
  while (Date.now() < deadline && identityState(identity) === "live") await Bun.sleep(25)
  return identityState(identity) !== "live"
}

/**
 * Terminate a lingering `agent-host` whose child and descendants already exited cleanly
 * (`host.json` reports `status: "stopped"` and `cleanup.complete: true`) so `task archive` or
 * `stop` is never held hostage by a stuck shutdown socket.
 */
export async function reapFinishedLingeringHost(home: string, run: RunRecord): Promise<void> {
  const host = readHost(home, run.id)
  const finished =
    host !== null &&
    host.generation === run.generation &&
    host.status === "stopped" &&
    host.cleanup?.complete === true
  if (!finished) return
  const children = [
    run.lead,
    host.lead,
    ...(host.descendants ?? []),
    ...(host.cleanup?.remaining ?? []),
    ...(host.cleanup?.unverified ?? []),
  ]
  const hostId = hostWitness(run, host)
  if (!hostId || identityState(hostId) !== "live") return
  if (children.some((id) => id && identityState(id) !== "dead")) return
  if (!(await signalAndWaitDead(hostId, "SIGTERM", 1500))) {
    await signalAndWaitDead(hostId, "SIGKILL", 500)
  }
}

export async function settleDeadHost(
  home: string,
  id: string,
  generation: number,
  stop = false,
): Promise<RunRecord | null> {
  const run = readRun(home, id)
  if (!run || run.generation !== generation) return run
  const host = readHost(home, id)
  if (["stopped", "failed"].includes(run.status) && !activeRun(home, run)) return run
  const witness = hostWitness(run, host)
  if (!witness || identityState(witness) !== "dead") return run
  const starter = run.status === "starting" ? run.launchOwner?.identity : undefined
  if (starter && identityState(starter) !== "dead") return run
  await reconcileRuns(home, [run], stop)
  return readRun(home, id)
}
