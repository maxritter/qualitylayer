import { type BranchState, branchState } from "../core/git/branch.ts"
import { startScriptTask } from "../core/integrations/start.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"
import { listProjects, locate } from "./api-projects.ts"

function validateTaskBody(body: Record<string, unknown>): Result<{
  request?: string
  from?: string
  title?: string
  type?: "feature" | "bugfix"
}> {
  const type = body.type
  if (type !== undefined && type !== "feature" && type !== "bugfix" && type !== "bug")
    return err({ code: "bad_args", message: '"type" is "feature" or "bugfix".' })
  if (
    (body.from !== undefined && typeof body.from !== "string") ||
    (body.request !== undefined && typeof body.request !== "string") ||
    (body.title !== undefined && typeof body.title !== "string")
  )
    return err({ code: "bad_args", message: '"request", "from" and "title" are strings.' })
  return ok({
    ...(typeof body.request === "string" ? { request: body.request } : {}),
    ...(typeof body.from === "string" ? { from: body.from } : {}),
    ...(typeof body.title === "string" ? { title: body.title } : {}),
    ...(type !== undefined ? { type: type === "feature" ? "feature" : "bugfix" } : {}),
  })
}

export async function postTask(ctx: Ctx, body: Record<string, unknown>) {
  const cwd = typeof body.cwd === "string" ? body.cwd : undefined
  const named = typeof body.project === "string" ? body.project : undefined
  const projects = await listProjects(ctx)
  const project = projects.find((p) =>
    cwd !== undefined ? p.paths.includes(cwd) : p.id === named || p.name === named,
  )
  const path = cwd ?? project?.paths[0]
  if (project === undefined || path === undefined) {
    return err({
      code: "bad_args",
      message: `Name a project QualityLayer knows: "project": "<id or name>" or "cwd": "<its checkout>". Known: ${projects.map((p) => p.name).join(", ") || "none"}.`,
    })
  }
  const validated = validateTaskBody(body)
  if (!validated.ok) return validated
  const scoped: Ctx = { ...ctx, env: { cwd: () => path, get: (name) => ctx.env.get(name) } }
  return startScriptTask(scoped, validated.data)
}

export async function taskBranch(ctx: Ctx, id: string): Promise<Result<BranchState>> {
  const found = await locate(ctx, id)
  return found.ok ? ok(await branchState(ctx, found.data.task)) : found
}
