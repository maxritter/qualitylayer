import { realpath } from "node:fs/promises"
import { isAbsolute, join } from "node:path"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { type RepoRef, resolveRepo } from "../paths.ts"
import { keyOf, sessionKey } from "../task/binding.ts"
import { readBindingJson } from "../task/binding-index.ts"
import { observedTarget } from "../task/bound-target.ts"

type Binding = Awaited<ReturnType<typeof observedTarget>> | null

const denied = () =>
  err({
    code: "held",
    message:
      "Product needs one authorized project checkout. Select the project's workspace or run the Product command from its terminal.",
  })

async function exactBoundCheckout(ctx: Ctx, repo: RepoRef, slug: string) {
  const project = join(ctx.home, "projects", repo.id)
  const session = (await readBindingJson(ctx, join(project, "tasks", slug, "session.json"))) as {
    checkout?: unknown
  } | null
  const root = await realpath(repo.root)
  if (typeof session?.checkout === "string" && isAbsolute(session.checkout))
    return (await realpath(session.checkout)) === root
  const registered = (await readBindingJson(ctx, join(project, "project.json"), 64 * 1024)) as {
    paths?: unknown
  } | null
  if (!Array.isArray(registered?.paths) || registered.paths.length > 8) return false
  const candidates = new Set(
    await Promise.all(
      registered.paths.map((path: unknown) =>
        typeof path === "string" && isAbsolute(path) ? realpath(path).catch(() => null) : null,
      ),
    ),
  )
  candidates.delete(null)
  return candidates.size === 1 && candidates.has(root)
}

const sameRoot = async (a: string, b: string) => (await realpath(a)) === (await realpath(b))

async function terminalCheckout(ctx: Ctx, binding: Binding) {
  const found = await resolveRepo(ctx)
  if (found.ok) return found.data
  if (binding?.kind !== "bound" || found.error.code !== "not_a_repo") return null
  return (await exactBoundCheckout(ctx, binding.repo, binding.slug)) ? binding.repo : null
}

async function authorizedCheckout(ctx: Ctx, session?: string): Promise<RepoRef | null> {
  const key = session ? keyOf(session) : sessionKey(ctx.env)
  const binding = key ? await observedTarget(ctx, key) : null
  if (binding?.kind === "blocked") return null
  const found = await terminalCheckout(ctx, binding)
  if (!found || binding?.kind !== "bound") return found
  return (await sameRoot(found.root, binding.repo.root)) ? binding.repo : null
}

export async function resolveProductKnowledgeRepo(
  ctx: Ctx,
  session?: string,
): Promise<Result<RepoRef>> {
  try {
    const repo = await authorizedCheckout(ctx, session)
    return repo ? ok(repo) : denied()
  } catch {
    return denied()
  }
}
