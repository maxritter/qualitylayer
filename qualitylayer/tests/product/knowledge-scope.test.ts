import { expect, test } from "bun:test"
import { mkdir, mkdtemp, realpath, rm, symlink } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { resolveProductKnowledgeRepo } from "../../src/core/product/knowledge-scope.ts"
import { realCtx } from "../../src/ctx.ts"

test("Product knowledge opens only the one checkout the terminal names", async () => {
  const temp = await realpath(await mkdtemp(join(tmpdir(), "ql-knowledge-scope-")))
  try {
    const [repo, plain] = [join(temp, "repo"), join(temp, "plain")]
    await Promise.all([mkdir(join(repo, "nested"), { recursive: true }), mkdir(plain)])
    await symlink(repo, join(temp, "alias"))
    expect(await Bun.spawn(["git", "init", "-q", repo]).exited).toBe(0)
    const at = (cwd: string) => ({
      ...realCtx({ cwd, env: { PATH: process.env.PATH } }),
      home: join(temp, "home"),
    })
    const open = async (cwd: string) => {
      const result = await resolveProductKnowledgeRepo(at(cwd))
      return result.ok ? await realpath(result.data.root) : result.error.code
    }

    expect(await open(repo)).toBe(repo)
    expect(await open(join(temp, "alias"))).toBe(repo)
    expect(await open(join(repo, "nested"))).toBe(repo)
    expect(await open(plain)).toBe("held")
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
})
