import type { Ctx } from "../../ctx.ts"
import { detectAgent } from "../agents/detect.ts"
import { quotedBlock } from "../quoted.ts"
import { openThreads } from "../review/triage.ts"
import { type Task, touchSession } from "../task/store.ts"
import { isBeside, ownerOf, prFlag } from "./pr-beside.ts"
import { checkOf, type PrCheck, remarkKey, threadWordsKey } from "./pr-record.ts"
import { type PrRemark, readableConversation, rowOf } from "./pr-threads.ts"
import { MAX_ATTEMPTS, type WatchRecord } from "./pr-watch-record.ts"
import { run as runCommand } from "./pull-request.ts"
import { stateOf } from "./pull-request-gh.ts"
import { askHost } from "./pull-request-host.ts"

const POLL_MS = 60_000
/** The task's session is kept alive this often while the command waits. */
const BEAT_MS = 15_000
/** Failed logs cap: lines of the tail, then characters. */
const LOG_LINES = 80
const LOG_CHARS = 6000
/** Failed checks whose logs are read in one answer. */
const LOGS_READ = 5

/** A failing check, with the end of what its run printed when it failed. */
export type FailingCheck = { name: string; url: string; log: string }

export type Snapshot = {
  state: "open" | "merged" | "closed"
  mergeable: string
  base: string
  head: string
  number: number | null
  checks: PrCheck[]
  mergeCommit?: string
}

export type ReviewersSaid = {
  open_threads?: number
  remarks?: PrRemark[]
}

const looked = new Map<string, { at: number; snapshot: Snapshot }>()

/** Terminal colour codes: an escape, a bracket, digits and a letter. */
const COLOURS = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`, "g")

/** The end of a run's log: colours and carriage returns dropped, the last lines, capped. */
export function tailOf(text: string, lines = LOG_LINES, chars = LOG_CHARS): string {
  const clean = text.replace(COLOURS, "").replaceAll("\r", "").trimEnd()
  const kept = clean.split("\n").slice(-lines).join("\n")
  return kept.length > chars ? kept.slice(kept.length - chars) : kept
}

/** What the host says of the pull request now, remembered for one cadence; null when it cannot be read. */
export async function snapshotOf(
  ctx: Ctx,
  task: Task,
  url: string,
  ttl: number,
): Promise<Snapshot | null> {
  const known = looked.get(task.dir)
  if (known !== undefined && ctx.clock.now() - known.at < ttl) return known.snapshot
  const pull = await askHost(
    ctx,
    task,
    { url },
    "number,state,mergeable,baseRefName,headRefOid,statusCheckRollup,mergeCommit",
  )
  if (pull === null) return null
  const snapshot: Snapshot = {
    state: stateOf(pull),
    mergeable: (pull.mergeable ?? "").toUpperCase(),
    base: pull.baseRefName ?? "",
    head: pull.headRefOid ?? "",
    number: typeof pull.number === "number" ? pull.number : null,
    checks: (pull.statusCheckRollup ?? []).map(checkOf),
    ...(pull.mergeCommit?.oid ? { mergeCommit: pull.mergeCommit.oid } : {}),
  }
  looked.set(task.dir, { at: ctx.clock.now(), snapshot })
  return snapshot
}

const isUrl = (text: string) => /^https?:\/\//.test(text)

/** The failing checks with the tail of each run's failed log; a run shared by several checks is read once. */
export async function failingWithLogs(
  ctx: Ctx,
  task: Task,
  failed: (PrCheck | FailingCheck)[],
): Promise<FailingCheck[]> {
  const logs = new Map<string, string>()
  const out: FailingCheck[] = []
  for (const check of failed) {
    if ("log" in check) {
      out.push(check)
      continue
    }
    const run = /\/actions\/runs\/(\d+)/.exec(check.detail)?.[1]
    let log = ""
    if (run !== undefined && logs.size < LOGS_READ) {
      if (!logs.has(run)) {
        const asked = await runCommand(ctx, task.repoRoot, [
          "gh",
          "run",
          "view",
          run,
          "--log-failed",
        ])
        logs.set(run, asked !== null && asked.code === 0 ? tailOf(asked.stdout) : "")
        log = logs.get(run) ?? ""
      } else
        log = `(the same run as ${out.find((c) => c.url.includes(`/runs/${run}`))?.name ?? "the check above"})`
    }
    out.push({ name: check.name, url: isUrl(check.detail) ? check.detail : "", log })
  }
  return out
}

/** The files git names as conflicting between the task's branch and the base; empty when git cannot say. */
export async function conflictFiles(ctx: Ctx, task: Task, base: string): Promise<string[]> {
  if (base === "" || isBeside(task)) return []
  await ctx.git.run(task.repoRoot, ["fetch", "--quiet", "origin", base])
  const merged = await ctx.git.run(task.repoRoot, [
    "merge-tree",
    "--write-tree",
    "--name-only",
    "--no-messages",
    task.branch ?? "HEAD",
    `origin/${base}`,
  ])
  if (merged.code !== 1) return []
  return merged.stdout
    .split("\n")
    .slice(1)
    .map((line) => line.trim())
    .filter((line) => line !== "")
}

/** Sleep, keeping the task's session alive as the waits do. */
export async function nap(ctx: Ctx, task: Task, ms: number): Promise<void> {
  let left = ms
  while (left > 0) {
    const step = Math.min(left, BEAT_MS)
    await ctx.clock.sleep(step)
    left -= step
    try {
      await touchSession(ctx, ownerOf(task), detectAgent(ctx.env), "busy")
    } catch {
      // keeping the session alive is a courtesy
    }
  }
}

export function cadenceOf(ctx: Ctx): number {
  const given = Number(ctx.env.get("QUALITYLAYER_TEAM_POLL_MS"))
  return Number.isFinite(given) && given > 0 ? given : POLL_MS
}

/** The remarks as the agent reads them: each one's words quoted, since they are someone else's. */
export const quotedRemarks = (remarks: readonly PrRemark[]): PrRemark[] =>
  remarks.map((remark) => ({ ...remark, text: quotedBlock(remark.text) }))

/**
 * Once the checks pass, what the reviewers wrote that still waits on the agent: the threads the
 * author has not triaged, and the remarks it was not told of before (each is told once). A read gh
 * cannot answer adds nothing; the checks' green stands.
 */
export async function reviewersSaid(
  ctx: Ctx,
  task: Task,
  url: string,
  told: string[],
): Promise<{ fields: ReviewersSaid; told: string[] }> {
  // One read: what the agent may see is what it is given and what is now told. A held thread or remark
  // is in neither, so its hand-over (even one made during this call) still wakes it.
  const given = (await readableConversation(ctx, task, url)) ?? { threads: [], remarks: [] }
  const threads = (await openThreads(ctx, task, url, given.threads)).filter(
    (t) => t.needs_triage,
  ).length
  const threadKeys = given.threads
    .map((thread) => threadWordsKey(rowOf(thread)))
    .filter((key): key is string => key !== null)
  const remarks = given.remarks.filter((r) => !told.includes(remarkKey(r.id)))
  return {
    fields: {
      ...(threads > 0 ? { open_threads: threads } : {}),
      ...(remarks.length > 0 ? { remarks: quotedRemarks(remarks) } : {}),
    },
    told: [...new Set([...told, ...threadKeys, ...remarks.map((r) => remarkKey(r.id))])],
  }
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`

export function greenWords(task: Task, said: ReviewersSaid): string {
  const parts = ["All checks pass."]
  // `next` triages the threads of the task's own request alone.
  const reads = isBeside(task)
    ? `qualitylayer pr read --task ${task.slug}${prFlag(task)} for their words`
    : `qualitylayer next --task ${task.slug} for their triage`
  if (said.open_threads !== undefined)
    parts.push(
      `${count(said.open_threads, "review thread")} ${said.open_threads === 1 ? "waits" : "wait"}: run ${reads}.`,
    )
  if (said.remarks !== undefined)
    parts.push(
      `${count(said.remarks.length, "new remark")} on the pull request: read them, and ask the author in the App before changing anything one asks for.`,
    )
  parts.push(parts.length === 1 ? "Say so in one line and stop." : "Then stop.")
  return parts.join(" ")
}

export function gaveUpSay(w: Pick<WatchRecord, "failing">): string {
  const conflict = w.failing.length === 0
  return `Stopped after ${MAX_ATTEMPTS} attempts: ${
    conflict ? "the conflicts remain" : `${w.failing.join(", ")} still fails`
  }. Tell the person what still fails and stop.`
}
