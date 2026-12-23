import { readConfig } from "../../core/config.ts"
import type { RepoRef } from "../../core/paths.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { askBoardServer } from "./board-server.ts"

const NOT_STARTED = "Could not start Chat. Check the agent in the App."

export async function askFromCli(
  ctx: Ctx,
  repo: RepoRef,
  scope: string,
  request: string,
  agent?: string,
): Promise<Result<unknown>> {
  try {
    if (!request.trim()) throw Error("Supply a request with --text.")
    const input = {
      scope,
      request,
      agent: agent ?? (await readConfig(ctx)).planning.defaults.agent,
    }
    const result = await askBoardServer<{ id?: string; task?: string }>(ctx, repo, "/ask", input, {
      closed: "Open QualityLayer on this machine to start a Chat.",
      failed: NOT_STARTED,
    })
    if (!result.id) throw Error(NOT_STARTED)
    return ok({ run: result.id, task: result.task })
  } catch (e) {
    return err({
      code: "bad_args",
      message: e instanceof Error ? e.message : "Could not start Chat.",
    })
  }
}
