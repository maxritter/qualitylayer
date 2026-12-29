// Where a task's records are, for the suites that walk one through the built binary.

import { join } from "node:path"
import { frontmatterOf, planPath } from "./scriptedAgent.ts"
import type { TmpRepo } from "./tmpRepo.ts"

export const readme = async (root: string, slug: string) =>
  frontmatterOf(await Bun.file(planPath(root, slug)).text())

/** The folder QualityLayer keeps a task's runtime state in, under the temp home. */
export async function runtimeDir(repo: TmpRepo, slug: string): Promise<string> {
  const projects = join(repo.home, ".qualitylayer", "projects")
  const [id] = await Array.fromAsync(new Bun.Glob("*").scan({ cwd: projects, onlyFiles: false }))
  return join(projects, id as string, "tasks", slug)
}
