// The gates a factory declares after the builds and after the merge (`pr.watch.gates`): a green build is
// no passed quality gate, and a merge is no rollout. Each is a command of the project, taken like a
// suite's commands from the factory the task started with. The server asks it after a read of the pull
// request (never on a clock of its own), `pr watch` while the agent waits, nobody again once it passed for
// the commit, and only while the task's checkout stands on this change. A request in a second repository
// is asked about by the same commands from the same checkout; `QL_REPOSITORY` tells them which one it is.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { FactoryPrGate } from "../../factory-contracts.ts"
import { runBounded } from "../factory-runtime/bounded-process.ts"
import { shellArgv } from "../factory-runtime/check-command-line.ts"
import { buildScrubbedCheckEnv } from "../factory-runtime/check-environment.ts"
import { pinnedRunOf } from "../factory-runtime/stage-text.ts"
import { WorkflowStateBusy } from "../lock-busy.ts"
import type { Task } from "../task/store.ts"
import { requestName } from "./pr-address.ts"
import { ownerOf } from "./pr-beside.ts"
import { gateCommit, gateDue } from "./pr-gate-words.ts"
import {
  type PrGate,
  type PullRequestRecord,
  readPullRequestRecord,
  writePullRequestRecord,
} from "./pr-record.ts"
import { gatesPath, readGates } from "./pr-record-beside.ts"

const GATE_TIMEOUT_MS = 120_000
const REASON_CHARS = 200
const LOG_CHARS = 4000

/** What a gate's command says by how it ends; docs/reference/factory-schema.mdx tells people the same. */
const EXITS: Record<number, PrGate["state"]> = {
  0: "passed",
  1: "failed",
  75: "waiting",
  77: "person",
}

/** The commit an answer is for, on a line of its own: `commit: 3f2a1b0…`. */
const FOR_COMMIT = /^commit: *([0-9a-f]{7,64})\s*$/im

const sameCommit = (a: string, b: string) => a.startsWith(b) || b.startsWith(a)

type Said = Pick<PrGate, "state" | "reason" | "log">

function saidBy(ran: { exitCode: number | null; timedOut: boolean; out: string }, commit: string) {
  const { exitCode, timedOut, out } = ran
  const answersFor = FOR_COMMIT.exec(out)?.[1]?.toLowerCase()
  if (answersFor !== undefined && !sameCommit(answersFor, commit))
    return { state: "waiting", reason: `the last answer is for ${answersFor.slice(0, 7)}` } as const
  const line = out.split("\n").find((each) => each.trim() !== "" && !FOR_COMMIT.test(each)) ?? ""
  const reason = line.trim().slice(0, REASON_CHARS)
  const state = timedOut ? undefined : EXITS[exitCode ?? -1]
  // A command that broke says nothing of the change: somebody has to look at the command.
  if (state === undefined) {
    const how = timedOut ? "took longer than two minutes" : `ended with ${exitCode}`
    return { state: "person", reason: `its command ${how}${reason ? `: ${reason}` : ""}` } as const
  }
  return { state, reason, ...(state === "failed" ? { log: out.slice(-LOG_CHARS) } : {}) }
}

async function ask(
  ctx: Ctx,
  task: Task,
  gate: FactoryPrGate,
  { commit, record }: { commit: string; record: PullRequestRecord },
): Promise<Said> {
  const metadata = {
    QL_COMMIT: commit,
    QL_BRANCH: record.branch,
    QL_BASE: record.base,
    QL_PULL_REQUEST: record.url,
    QL_REPOSITORY: requestName(record.url, null),
  }
  try {
    const ran = await runBounded(
      ctx,
      shellArgv({ command: gate.run, repoRoot: task.repoRoot }, ""),
      {
        cwd: task.repoRoot,
        env: buildScrubbedCheckEnv(ctx.env, { metadata }),
        timeoutMs: GATE_TIMEOUT_MS,
      },
    )
    return saidBy({ ...ran, out: `${ran.stdout}\n${ran.stderr}`.trim() }, commit)
  } catch (cause) {
    return { state: "person", reason: `its command did not start: ${(cause as Error).message}` }
  }
}

/** Why the gates are not asked here now: their command would run on something else than this change. */
async function elsewhere(
  ctx: Ctx,
  task: Task,
  { state, branch, base }: PullRequestRecord,
): Promise<string | null> {
  const own = branch || (task.branch ?? "")
  const fits = state === "merged" ? [own, base] : [own]
  const shown = await ctx.git
    .run(task.repoRoot, ["branch", "--show-current"], { fresh: true })
    .catch(() => null)
  const here = shown?.stdout.trim() ?? ""
  if (here !== "" && fits.includes(here)) return null
  return `the checkout is on ${here || "no branch"}, not on ${fits.join(" or ")}`
}

/** Every declared gate with its answer for the commit that counts, the ones whose turn it is asked one after the other. */
async function answersOf(
  ctx: Ctx,
  task: Task,
  record: PullRequestRecord,
  declared: Readonly<Record<string, FactoryPrGate>>,
  noBuilds: boolean,
): Promise<PrGate[]> {
  const commit = gateCommit(record)
  // The commands are the task's own code: its own change has to stand there, whichever request they are about.
  const owner = ownerOf(task)
  const own = owner === task ? record : await readPullRequestRecord(ctx, owner)
  const away = own && (await elsewhere(ctx, owner, own))
  const gates: PrGate[] = []
  for (const [id, gate] of Object.entries(declared)) {
    const { after } = gate
    const before = record.gates?.find((each) => each.id === id && each.commit === commit)
    const asked = before?.since || (noBuilds ? ctx.clock.now() : 0)
    const due = gateDue({ after, since: asked }, record)
    const since = due ? asked || ctx.clock.now() : 0
    let said: Said = { state: before?.state ?? "waiting", reason: before?.reason ?? "" }
    if (due && said.state !== "passed")
      said =
        away === null
          ? await ask(ctx, task, gate, { commit, record })
          : { state: "waiting", reason: away }
    gates.push({ id, name: gate.label ?? id, after, ...said, commit, since })
  }
  return gates
}

type Seen = Partial<Pick<PullRequestRecord, "state" | "head" | "base" | "checks" | "mergeCommit">>

/**
 * Ask the gates whose turn it is and keep what they said; the record with it. `seen` is a newer read.
 * Nobody asks while the request is on hold, and else one process at a time: another one goes on with the
 * answers known so far. `noBuilds`: this request gets no builds, so what comes after them is due now.
 */
export async function askGates(
  ctx: Ctx,
  task: Task,
  seen: Seen = {},
  noBuilds = false,
): Promise<PullRequestRecord | null> {
  const kept = await readPullRequestRecord(ctx, task)
  const declared = (await pinnedRunOf(ctx, ownerOf(task)))?.pinnedSpec.pr?.watch?.gates ?? {}
  if (kept === null || Object.keys(declared).length === 0) return kept && { ...kept, ...seen }
  const record = { ...kept, ...seen }
  if (Object.keys(seen).length > 0) await writePullRequestRecord(ctx, task, record)
  if (record.hold && record.state === "open") return record
  try {
    await ctx.fs.withLock(
      join(task.runtimeDir, "pull-request-gates.lock"),
      async () => {
        const gates = await answersOf(ctx, task, record, declared, noBuilds)
        const text = JSON.stringify({ url: record.url, gates }, null, 2)
        await ctx.fs.atomicWrite(gatesPath(task), `${text}\n`)
      },
      { waitMs: 0, label: "the gates of a pull request" },
    )
  } catch (cause) {
    if (!(cause instanceof WorkflowStateBusy)) throw cause
  }
  const gates = await readGates(ctx, task, record.url)
  return { ...record, ...(gates.length > 0 ? { gates } : {}) }
}
