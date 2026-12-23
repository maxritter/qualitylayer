import { type RepoRef, resolveRepo } from "../core/paths.ts"
import { type Ctx, err } from "../ctx.ts"
import { registeredProjects } from "./api-projects.ts"
import { json } from "./http-result.ts"

export async function repoFor(ctx: Ctx, id: string) {
  const project = (await registeredProjects(ctx)).find((p) => p.id === id)
  const root = project?.paths[0]
  if (!root) return
  const repo = await resolveRepo({ ...ctx, env: { cwd: () => root, get: (k) => ctx.env.get(k) } })
  return repo.ok && repo.data.id === id ? repo.data : undefined
}

/** The project checkout behind a board request, or the reply that refuses it. */
export async function openBoard(
  ctx: Ctx,
  id: string,
  authorised: boolean,
): Promise<{ repo: RepoRef } | { reply: Response }> {
  if (!authorised)
    return {
      reply: json(
        err({
          code: "not_owner",
          message: "Open the board in the local App or a browser it opened.",
        }),
      ),
    }
  const repo = await repoFor(ctx, id)
  if (!repo)
    return {
      reply: json(
        err({ code: "no_task", message: "Open the project checkout before using its board." }),
      ),
    }
  return { repo }
}
