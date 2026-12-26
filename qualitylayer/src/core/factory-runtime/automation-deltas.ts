// What changed on the pull requests an automation watches, across the repositories it names.

import { basename, isAbsolute, join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { FactoryAutomationDef, FactorySpec } from "../../factory-contracts.ts"
import type { ForgeKind } from "./forge-command.ts"
import { fetchForgePrDelta, type PrDeltaItem } from "./forge-pr-delta.ts"
import { resolveContainedPath } from "./paths.ts"

type DeltaInput = {
  checkoutRoot: string
  automation: FactoryAutomationDef
  spec?: FactorySpec
  fetchDelta?: typeof fetchForgePrDelta
}

async function checkoutFor(ctx: Ctx, root: string, repository: string) {
  if (isAbsolute(repository)) return repository
  if (repository === basename(root)) return root
  const local = join(root, repository)
  if (await ctx.fs.exists(join(local, ".git"))) return resolveContainedPath(root, repository)
  const dir = join(ctx.home, "projects")
  for (const id of await ctx.fs.readdir(dir)) {
    const meta = join(dir, id, "project.json")
    if (!(await ctx.fs.exists(meta))) continue
    const project = JSON.parse(await ctx.fs.readFile(meta)) as { paths?: string[]; name?: string }
    const path = project.paths?.find(
      (p) => basename(p) === repository || project.name === repository || id === repository,
    )
    if (path) return path
  }
  throw Error(`No local checkout for ${repository}`)
}

/** The changes on every pull request an automation watches, and each one's new cursor. */
export async function collectDeltas(
  ctx: Ctx,
  input: DeltaInput,
  forge: ForgeKind,
  previous: Record<string, string>,
  output: { items: PrDeltaItem[]; heads: Record<string, string> },
) {
  const def = input.automation
  const { items, heads } = output
  const repositories =
    def.repositories ??
    input.spec?.repositories.filter((r) => !r.deferred).map((r) => `${r.owner}/${r.name}`) ??
    []
  for (const repository of repositories.length ? repositories : [""]) {
    const slug = /^[\w.-]+\/[\w.-]+$/.test(repository) && !repository.startsWith(".")
    const cwd =
      repository && !slug
        ? await checkoutFor(ctx, input.checkoutRoot, repository)
        : input.checkoutRoot
    const prefix = repository ? `${repository}\0` : ""
    const knownHeads = Object.fromEntries(
      Object.entries(previous)
        .filter(([k]) => k.startsWith(prefix))
        .map(([k, v]) => [k.slice(prefix.length), v]),
    )
    const result = await (input.fetchDelta ?? fetchForgePrDelta)(cwd, forge, {
      authoredByMe: def.pullRequests !== "all-open",
      knownHeads,
      repository: slug ? repository : undefined,
      delta: def.delta,
    })
    if (!result.ok) throw Error(result.message)
    for (const [id, value] of Object.entries(result.heads)) heads[prefix + id] = value
    for (const item of result.items)
      items.push({ ...item, repository: repository || item.repository })
  }
}
