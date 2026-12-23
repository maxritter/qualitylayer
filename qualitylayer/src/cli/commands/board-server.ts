// Board commands that need this computer's server: starting a Chat, and everything on another machine.

import type { RepoRef } from "../../core/paths.ts"
import { registerProject } from "../../core/task/store.ts"
import type { Ctx } from "../../ctx.ts"
import { ensureCockpit } from "../../server/lock.ts"

type Said = { ok?: boolean; error?: { message?: string } | string }

const reason = ({ error }: Said) => (typeof error === "string" ? error : error?.message)

const PLAIN_WORDS = {
  closed: "QualityLayer is not running here. Start it with qualitylayer app ensure.",
  failed: "QualityLayer could not do this. Try again.",
}

/** One request to the project's Board on this computer's server, with its key; throws what it refuses. */
export async function askBoardServer<T>(
  ctx: Ctx,
  repo: RepoRef,
  path: string,
  input?: unknown,
  words = PLAIN_WORDS,
): Promise<T> {
  await registerProject(ctx, repo)
  const lock = await ensureCockpit(ctx, { explicit: false })
  if (!lock) throw Error(words.closed)
  const response = await ctx.http.fetch(
    `http://127.0.0.1:${lock.port}/api/projects/${encodeURIComponent(repo.id)}/board${path}`,
    {
      headers: { "x-qualitylayer-token": lock.token, "content-type": "application/json" },
      ...(input === undefined ? {} : { method: "POST", body: JSON.stringify(input) }),
      signal: AbortSignal.timeout(60_000),
    },
  )
  const said = (await response.json().catch(() => ({}))) as T & Said
  if (!response.ok || said.ok === false) throw Error(reason(said) || words.failed)
  return said
}
