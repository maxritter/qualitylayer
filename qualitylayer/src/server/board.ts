import { isNativeAgent } from "../core/agents/ids.ts"
import { changeBoard, getCard, required } from "../core/board/actions.ts"
import { chatRequest } from "../core/board/ask.ts"
import type { Launcher } from "../core/board/dispatch.ts"
import { readPlanners } from "../core/board/planners.ts"
import { readProgress } from "../core/board/progress.ts"
import { boardSources } from "../core/board/sources.ts"
import { boardFile, readLedger, snapshot } from "../core/board/store.ts"
import type { BoardAction } from "../core/board/types.ts"
import type { RepoRef } from "../core/paths.ts"
import { isMakekitInstalled } from "../core/product/makekit-availability.ts"
import { type Ctx, err, ok } from "../ctx.ts"
import { remoteManageTask } from "./board-mirror.ts"
import { openBoard, repoFor } from "./board-repo.ts"
import {
  boardTargetCheckoutRoute,
  boardTargetFoldersRoute,
  boardTargetsRoute,
} from "./board-targets.ts"
import { manageTask } from "./board-tasks.ts"
import { json } from "./http-result.ts"
import type { Machines } from "./machines/manager.ts"
import { readArtifactBody } from "./request-body.ts"
import type { Hub } from "./watch.ts"

export { watchBoards } from "./board-watch.ts"

async function postBoardAction(
  ctx: Ctx,
  repo: RepoRef,
  request: Request,
  hub: Hub,
  machines?: Machines,
) {
  const action = JSON.parse(
    new TextDecoder().decode(await readArtifactBody(request, 1024 * 1024)),
  ) as BoardAction
  if (!Number.isSafeInteger(action?.revision)) throw Error("Refresh the board before changing it.")
  // `qualitylayer board` names the agent that ran it; the App's own click is the person's.
  const by = new URL(request.url).searchParams.get("by")
  const result = await changeBoard(
    ctx,
    repo,
    action,
    isNativeAgent(by) ? by : "You",
    (op, ref, remote) =>
      remote ? remoteManageTask(machines, op, ref, remote) : manageTask(ctx, op, ref),
  )
  if (!result.ok) return result
  hub.publish({ type: "task-changed", path: boardFile(ctx, repo) })
}

async function boardView(ctx: Ctx, repo: RepoRef, request: Request) {
  const [state, planners, sources] = await Promise.all([
    readLedger(ctx, repo),
    readPlanners(ctx),
    new URL(request.url).searchParams.has("compact") ? undefined : boardSources(ctx, repo),
  ])
  const view = await readProgress(ctx, repo, snapshot(state))
  return { ...view, ...planners, cwd: repo.root, sources }
}

export async function boardRoute(
  ctx: Ctx,
  id: string,
  request: Request,
  { authorised, hub, machines }: { authorised: boolean; hub: Hub; machines?: Machines },
) {
  const opened = await openBoard(ctx, id, authorised)
  if ("reply" in opened) return opened.reply
  const { repo } = opened
  try {
    if (request.method === "POST") {
      const refused = await postBoardAction(ctx, repo, request, hub, machines)
      if (refused) return json(refused)
    } else if (request.method !== "GET") return new Response(null, { status: 405 })
    return json(ok(await boardView(ctx, repo, request)))
  } catch (e) {
    return json(
      err({
        code: "bad_args",
        message: e instanceof Error ? e.message : "Unable to open the board.",
      }),
    )
  }
}

export async function boardTargetRoute(
  ctx: Ctx,
  id: string,
  subroute: string,
  asked: { request: Request; url: URL; authorised: boolean; hub: Hub; machines?: Machines },
): Promise<Response | null> {
  if (subroute !== "targets" && subroute !== "target-checkout" && subroute !== "target-folders")
    return null
  const { request, url, hub, machines } = asked
  const opened = await openBoard(ctx, id, asked.authorised)
  if ("reply" in opened) return opened.reply
  const { repo } = opened
  if (subroute === "targets") {
    return request.method === "GET"
      ? boardTargetsRoute(ctx, repo, machines, url)
      : new Response(null, { status: 405 })
  }
  if (subroute === "target-checkout") {
    return boardTargetCheckoutRoute(ctx, repo, machines, request, hub)
  }
  return request.method === "GET"
    ? boardTargetFoldersRoute(machines, url)
    : new Response(null, { status: 405 })
}

export async function askBoard(
  ctx: Ctx,
  id: string,
  request: Request,
  authorised: boolean,
  launch: Launcher,
) {
  if (!authorised || request.method !== "POST")
    return json(err({ code: "not_owner", message: "Start this Chat in the local project." }))
  const repo = await repoFor(ctx, id)
  if (!repo) return json(err({ code: "no_task", message: "Open the project first." }))
  try {
    const input = JSON.parse(new TextDecoder().decode(await readArtifactBody(request, 65536)))
    const scope = required(input.scope, "scope", 200)
    if (scope.startsWith("Board · ")) getCard(await readLedger(ctx, repo), scope.slice(8))
    else if (
      scope !== "Board" &&
      (!/^Product · (prd|brief|personas|design|research|makekit)( · [a-zA-Z0-9_-]+)?$/.test(
        scope,
      ) ||
        !(await isMakekitInstalled(ctx)))
    )
      throw Error("Choose a Board card or Product section in this project.")
    const start = chatRequest({
      project: id,
      cwd: repo.root,
      scope,
      request: required(input.request, "request"),
      agent: input.agent,
      key: crypto.randomUUID(),
    })
    const result = await launch(start, "")
    if (result.status === "failed")
      throw Error(result.error ?? "Check the selected agent and retry.")
    return json(ok({ id: result.id, task: result.task }))
  } catch (e) {
    return json(
      err({ code: "bad_args", message: e instanceof Error ? e.message : "Unable to start Chat." }),
    )
  }
}
