// What the Claude Code mod shows of every other QualityLayer task, in any project and with any
// agent: the tasks that need the person, the ones agents work on, and the open pull requests that
// wait on no one. Each row carries the App's own row words (ui/live-status.ts), so the band, the
// pane and the App's sidebar say the same. It reads only: no GitHub call, no write.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { withFileLock } from "../../file-lock.ts"
import { listAllTasks, type TaskSummary } from "../../server/api.ts"
import { cockpitUrl, liveLock } from "../../server/lock.ts"
import { appLinkOpensHere } from "../../server/machines/served.ts"
import { statusOf } from "../../ui/live-status.ts"
import { homeNeedsYou } from "../../ui/model.ts"
import { AGENT_NAMES, isNativeAgent } from "../agents/ids.ts"
import { readConfig } from "../config.ts"
import { WorkflowStateBusy } from "../lock-busy.ts"

/** How many rows a part lists, as Home does; the part's count says how many there are. */
export const BOARD_ROWS = 3

export type BoardRow = {
  id: string
  title: string
  project: string
  /** The App's row words: "Plan waits for your approval", "Answer in Codex", "Pull request · 2 threads". */
  words: string
  /** Since when it waits (Needs you) or its session runs (Running); null when unknown. */
  since: number | null
  /** The task in the App while the App runs; null otherwise. */
  link: string | null
  /** The command that resumes the agent, when the move is the person's outside the App. */
  command: string | null
  agent: string | null
  pr: { number: number | null; url: string; readAt: number } | null
  /** The build's tasks, done of all, while it builds. */
  progress: { done: number; total: number } | null
}

export type BoardPart = { rows: BoardRow[]; count: number }
export type PartKey = "needs" | "running" | "prs"
/** The three parts, and Home in the App while the App runs (null otherwise). */
export type Board = Record<PartKey, BoardPart> & { home: string | null }

const EMPTY: BoardPart = { rows: [], count: 0 }

/** The agent's watch is on the pull request: it is the agents' work, a Running row. */
const agentOnPullRequest = (task: TaskSummary): boolean => {
  const state = task.pullRequest?.watch?.state
  return state === "watching" || state === "fixing" || state === "resolving"
}

/** Which part a task belongs to, or null when it is finished or put away. */
export function partOf(task: TaskSummary, now: number, watchPullRequests: boolean): PartKey | null {
  if (task.archived) return null
  const row = statusOf(task, now).row
  const openPullRequest = task.stage === "shipped" && task.pullRequest?.state === "open"
  if (openPullRequest && !watchPullRequests) return null
  // Home's own answer: the board, `status` and Home's Needs you never disagree.
  if (homeNeedsYou(task, now)) return "needs"
  // The App counts an open pull request that waits on no one as shipped; the board keeps it in view
  // until it merges, under Running while the agent's watch works on it.
  if (openPullRequest) return agentOnPullRequest(task) ? "running" : "prs"
  return row.group === "shipped" ? null : "running"
}

function rowOf(task: TaskSummary, part: PartKey, now: number, port: number | null): BoardRow {
  const status = statusOf(task, now)
  const agent = task.session?.agent
  const pr = task.pullRequest
  const since =
    part === "needs"
      ? (task.waitingSince ?? task.session?.since ?? null)
      : part === "running"
        ? (task.session?.since ?? null)
        : null
  return {
    id: task.id,
    title: task.title,
    project: task.projectName,
    words: status.row.words,
    since,
    link: port === null ? null : cockpitUrl({ port }, task.id),
    command: status.command,
    agent: agent !== undefined && isNativeAgent(agent) ? AGENT_NAMES[agent] : null,
    pr: pr === undefined ? null : { number: pr.number, url: pr.url, readAt: pr.readAt },
    progress:
      task.stage === "implement" && task.progress !== null && task.progress.total > 0
        ? { done: task.progress.checked, total: task.progress.total }
        : null,
  }
}

/** Every task's row in its part, all of them, in the board's order: what the shared copy keeps. */
export type FullBoard = Record<PartKey, BoardRow[]> & { home: string | null }

export function collectBoard(
  tasks: TaskSummary[],
  options: { now: number; port: number | null; watchPullRequests: boolean },
): FullBoard {
  const parts: FullBoard = {
    needs: [],
    running: [],
    prs: [],
    home: options.port === null ? null : cockpitUrl({ port: options.port }),
  }
  for (const task of tasks) {
    const part = partOf(task, options.now, options.watchPullRequests)
    if (part !== null) parts[part].push(rowOf(task, part, options.now, options.port))
  }
  // What waited longest comes first; the rest keep the App's order, the newest task first.
  parts.needs.sort((a, b) => (a.since ?? options.now) - (b.since ?? options.now))
  return parts
}

/** One session's board: every row but its own task's, three to a part with the part's count. */
export function cutBoard(full: FullBoard, except?: string): Board {
  const cut = (rows: BoardRow[]): BoardPart => {
    const others = rows.filter((row) => row.id !== except)
    return others.length === 0 ? EMPTY : { rows: others.slice(0, BOARD_ROWS), count: others.length }
  }
  return {
    needs: cut(full.needs),
    running: cut(full.running),
    prs: cut(full.prs),
    home: full.home ?? null,
  }
}

/**
 * How old the shared copy may be. Every Claude Code session asks for the board on its own timer;
 * all of them read one copy, so the tasks are read at most this often however many sessions run.
 */
export const BOARD_FRESH_MS = 15_000
const BOARD_FILE = "board.json"

type Shared = { at: number; board: FullBoard }

function isBoardShape(board: unknown): board is FullBoard {
  if (board === null || typeof board !== "object") return false
  const record = board as Partial<FullBoard>
  return Array.isArray(record.needs) && Array.isArray(record.running) && Array.isArray(record.prs)
}

async function readShared(ctx: Ctx): Promise<Shared | null> {
  try {
    const shared = JSON.parse(await ctx.fs.readFile(join(ctx.home, BOARD_FILE))) as Shared
    return typeof shared?.at === "number" && isBoardShape(shared.board) ? shared : null
  } catch {
    return null
  }
}

async function computeBoard(ctx: Ctx): Promise<FullBoard> {
  const [tasks, config, lock] = await Promise.all([
    listAllTasks(ctx),
    readConfig(ctx),
    liveLock(ctx).catch(() => null),
  ])
  return collectBoard(tasks, {
    now: ctx.clock.now(),
    // A machine's own address opens nothing where the person sits: its board links to nothing.
    port: appLinkOpensHere(ctx.home) ? (lock?.port ?? null) : null,
    watchPullRequests: config.pullRequests.watch,
  })
}

/**
 * The board as `qualitylayer status --json --board` reports it: the shared copy while it is
 * fresh; else one process reads the tasks again under a lock it does not wait for, and a caller
 * that finds the lock held takes the last copy.
 */
export async function readBoard(ctx: Ctx, except?: string): Promise<Board> {
  const fresh = (shared: Shared | null): boolean =>
    shared !== null && ctx.clock.now() - shared.at < BOARD_FRESH_MS
  const before = await readShared(ctx)
  if (before !== null && fresh(before)) return cutBoard(before.board, except)
  try {
    const full = await withFileLock(
      join(ctx.home, "board.lock"),
      async () => {
        const again = await readShared(ctx)
        if (again !== null && fresh(again)) return again.board
        const board = await computeBoard(ctx)
        await ctx.fs.atomicWrite(
          join(ctx.home, BOARD_FILE),
          JSON.stringify({ at: ctx.clock.now(), board } satisfies Shared),
        )
        return board
      },
      { waitMs: 0, label: "the board read" },
    )
    return cutBoard(full, except)
  } catch (cause) {
    if (!(cause instanceof WorkflowStateBusy)) throw cause
    return cutBoard(before?.board ?? (await computeBoard(ctx)), except)
  }
}
