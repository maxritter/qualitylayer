// Planning-run launch and bound-run guards for `qualitylayer task start`.

import { join } from "node:path"
import { isNativeAgent, type NativeAgent } from "../../core/agents/ids.ts"
import { readConfig } from "../../core/config.ts"
import type { Config } from "../../core/config-values.ts"
import type { Incoming } from "../../core/interaction-docs/attachments.ts"
import { refused } from "../../core/next/refusal.ts"
import { projectRuntimeDir, resolveBoundRepo } from "../../core/paths.ts"
import { isArchived } from "../../core/task/archive.ts"
import { sessionKey } from "../../core/task/binding.ts"
import { listTasks, type Task } from "../../core/task/store.ts"
import type { Ctx, Result } from "../../ctx.ts"
import { ensureCockpit } from "../../server/lock.ts"
import { startBody } from "./launch-options.ts"

export type Planning =
  | { planning: "started"; run: string }
  | { planning: "waiting"; reason: string }

/** The model and effort of a planning start: those named, else the person's planning defaults. */
export function planningModel(
  config: Config,
  agent: NativeAgent,
  named: { model?: string; effort?: string },
): { model?: string; effort?: string } {
  const defaults = config.planning.defaults[agent]
  // Pi's own list decides its default when the server starts it.
  const saved = agent === "pi" ? {} : { model: defaults.model, effort: defaults.effort }
  return {
    ...saved,
    ...(named.model !== undefined ? { model: named.model } : {}),
    ...(named.effort !== undefined ? { effort: named.effort } : {}),
  }
}

/**
 * Ask the local server to start planning for the task, as the App does for a task that waits: the
 * person's planning defaults (agent, model, effort) unless `choice` names others. The server takes
 * the CLI's key as the start authority for this one call. A server that cannot be started, or
 * that refuses, leaves the task as it is and gives the reason.
 */
export async function startPlanning(
  ctx: Ctx,
  task: Pick<Task, "repoId" | "slug" | "repoRoot">,
  choice: { agent?: string; model?: string; effort?: string; files?: readonly Incoming[] },
): Promise<Planning> {
  const waiting = (reason: string): Planning => ({ planning: "waiting", reason })
  const config = await readConfig(ctx)
  const chosen = choice.agent ?? config.planning.defaults.agent
  if (!isNativeAgent(chosen))
    return waiting(
      "your planning default is another agent, which only the App starts; pass --agent <id> to choose one",
    )
  const lock = await ensureCockpit(ctx, { explicit: false })
  if (lock === null)
    return waiting(
      ctx.env.get("QUALITYLAYER_NO_COCKPIT") === "1"
        ? "the local server is not running, and QUALITYLAYER_NO_COCKPIT stops it from starting here"
        : "the local server is not running and could not be started",
    )
  const id = `${task.repoId}~${task.slug}`
  const sent = startBody(
    {
      agent: chosen,
      purpose: { kind: "task", task: id, phase: "planning" },
      cwd: task.repoRoot,
      works: "checkout",
      mode: "plain",
      settings: { answers: "app", ...planningModel(config, chosen, choice) },
      idempotencyKey: `task-start:${id}`,
    },
    choice.files ?? [],
  )
  try {
    const response = await ctx.http.fetch(`http://127.0.0.1:${lock.port}/api/agent-runs`, {
      method: "POST",
      headers: {
        "x-qualitylayer-token": lock.token,
        ...(sent instanceof FormData ? {} : { "content-type": "application/json" }),
      },
      body: sent instanceof FormData ? sent : JSON.stringify(sent),
      signal: AbortSignal.timeout(60_000),
    })
    const body = (await response.json().catch(() => ({}))) as { id?: unknown; error?: unknown }
    if (!response.ok)
      return waiting(
        typeof body.error === "string"
          ? body.error
          : `the local server answered ${response.status}`,
      )
    return { planning: "started", run: typeof body.id === "string" ? body.id : "" }
  } catch (cause) {
    return waiting(
      `the local server did not answer: ${cause instanceof Error ? cause.message : String(cause)}`,
    )
  }
}

/**
 * In a run already bound to a task, a `task start` with other words than the ones that started it
 * is refused, with the moves that go on. The same words again are a retry: it continues the task.
 */
export async function boundRunRefusal(bound: Ctx, request: string): Promise<Result<never> | null> {
  const slug = bound.env.get("QUALITYLAYER_TASK")
  if (bound.managedRunPurpose === undefined || slug === undefined || slug === "") return null
  const repo = await resolveBoundRepo(bound)
  if (!repo.ok) return null
  const task = (await listTasks(bound, repo.data)).find((t) => t.slug === slug)
  if (task === undefined || task.stage === "abandoned" || (await isArchived(bound, task)))
    return null
  const key = sessionKey(bound.env)
  const started =
    key === null
      ? null
      : await bound.fs
          .readFile(join(projectRuntimeDir(bound, repo.data.id), "sessions", `${key}.startup.json`))
          .then((text) => JSON.parse(text) as { slug?: unknown; words?: unknown })
          .catch(() => null)
  if (started?.slug === task.slug && started.words === request.trim()) return null
  return refused(
    `This run is bound to ${task.slug}; nothing was started. A new request starts in a new run.`,
    [
      { what: `${task.slug} continued`, move: "qualitylayer next" },
      { what: "a new task", move: "start a new task from the App's Home" },
    ],
  )
}
