// A submodule in a temporary repository, checked out and committed there: `lib/`, holding `lib.txt`.

import { join } from "node:path"
import type { TmpRepo } from "./tmpRepo.ts"

/** A commit needs a name, which this computer may not have set. */
async function named(repo: TmpRepo, checkout: string): Promise<void> {
  await repo.git(["-C", checkout, "config", "user.name", "Tester"])
  await repo.git(["-C", checkout, "config", "user.email", "t@example.invalid"])
}

/** Returns the submodule's own checkout. */
export async function addSubmodule(repo: TmpRepo): Promise<string> {
  const source = join(repo.root, "lib-source")
  await repo.git(["init", "--quiet", source])
  await named(repo, source)
  await Bun.write(join(source, "lib.txt"), "lib\n")
  await repo.git(["-C", source, "add", "-A"])
  await repo.git(["-C", source, "commit", "--quiet", "-m", "lib"])
  const add = ["submodule", "--quiet", "add", source, "lib"]
  await repo.git(["-c", "protocol.file.allow=always", ...add])
  await repo.git(["commit", "--quiet", "-m", "add lib"])
  const inside = join(repo.repo, "lib")
  await named(repo, inside)
  return inside
}
