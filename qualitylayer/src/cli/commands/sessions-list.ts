// What `qualitylayer sessions list` shows: the sessions of Settings › Sessions, and with --all the
// stopped ones that can be resumed.

import { AGENT_NAMES } from "../../core/agents/ids.ts"
import type { AgentKind, RunRecord } from "../../core/run/contracts.ts"
import { nativeSessionFile } from "../../core/run/control.ts"
import { listedRun } from "../../core/run/listed-run.ts"
import { listRuns, readRun } from "../../core/run/registry.ts"
import { waitingWords } from "../../core/run/session-words.ts"
import { sessionsView } from "../../core/run/sessions-view.ts"
import type { Ctx, Result } from "../../ctx.ts"
import { describeRun } from "../../server/agent-sessions.ts"

const nameOf = (agent: AgentKind) => (agent === "other" ? "another agent" : AGENT_NAMES[agent])

/** Stopped, with the agent's own record of the conversation still there to go on from. */
export const resumable = (ctx: Ctx, run: RunRecord): boolean =>
  (run.status === "stopped" || run.status === "failed") &&
  run.agent !== "other" &&
  nativeSessionFile(ctx, run) !== null

/** The model and effort a session was started or set to; none when the agent decides. */
function settingsOf(run: RunRecord | null) {
  const { model, effort } = run?.settings ?? {}
  return { ...(model ? { model } : {}), ...(effort ? { effort } : {}) }
}

type Row = {
  id: string
  agent: AgentKind
  model?: string
  effort?: string
  state: string
  on: string
  taskId: string | null
  step: string | null
}

const line = (row: Row) =>
  [
    row.id,
    [nameOf(row.agent), row.model, row.effort].filter(Boolean).join(" "),
    row.state,
    row.step ? `${row.on} (${row.step})` : row.on,
  ].join(" · ")

/** What runs; with `all`, also the stopped sessions that can go on. */
export async function listSessions(ctx: Ctx, all: boolean): Promise<Result<unknown>> {
  const view = await sessionsView(ctx, describeRun(ctx))
  const running = await Promise.all(
    view.sessions.map(async (row) => {
      const run = readRun(ctx.home, row.run)
      const waiting = run ? await waitingWords(ctx, run) : 0
      return {
        id: row.run,
        agent: row.agent,
        ...settingsOf(run),
        state: row.words,
        idle: row.idle,
        on: row.task,
        taskId: row.taskId,
        project: row.project?.name ?? null,
        step: row.step,
        ...(waiting > 0 ? { wordsWaiting: waiting } : {}),
      }
    }),
  )
  const stopped = all
    ? await Promise.all(
        listRuns(ctx.home)
          .filter((run) => !listedRun(run) && resumable(ctx, run))
          .map(async (run) => {
            const { task, taskId, project, step } = await describeRun(ctx)(run)
            const state = run.status === "failed" ? "Failed" : "Stopped"
            const what = { on: task, taskId, project: project?.name ?? null, step }
            return { id: run.id, agent: run.agent, ...settingsOf(run), state, idle: false, ...what }
          }),
      )
    : []
  const sessions = [...running, ...stopped]
  return {
    ok: true,
    data: { sessions },
    terminalText:
      sessions.length > 0 ? sessions.map(line).join("\n") : "No agent session is running.",
  }
}
