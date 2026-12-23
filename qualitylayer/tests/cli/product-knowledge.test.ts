import { expect, test } from "bun:test"
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { resolveRepo } from "../../src/core/paths.ts"
import { initProductWithLibrary } from "../../src/core/product/library.ts"
import { updateProductDocs } from "../../src/core/product/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { entitleState, licensedSource } from "../helpers/entitled.ts"

const main = join(import.meta.dir, "../../src/main.ts")
const licensed = licensedSource()

test("Product commands and session guidance use the active project", async () => {
  const temp = await mkdtemp(join(tmpdir(), "ql-product-cli-"))
  const env = {
    HOME: temp,
    QUALITYLAYER_HOME: join(temp, "state"),
    QUALITYLAYER_API_BASE: "http://127.0.0.1:9",
    POLAR_API_BASE: "http://127.0.0.1:9",
    ...licensed.env,
    PATH: process.env.PATH ?? "/usr/bin:/bin",
    QUALITYLAYER_REVIEW_READ_ONLY: "1",
  }
  entitleState(env.QUALITYLAYER_HOME)
  const one = join(temp, "one")
  const two = join(temp, "two")
  const cli = async (cwd: string, ...args: string[]) => {
    const child = Bun.spawn([process.execPath, ...licensed.args, main, ...args, "--json"], {
      cwd,
      env,
      stdout: "pipe",
      stderr: "pipe",
    })
    const [exit, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ])
    if (exit !== 0) throw new Error(stderr || stdout)
    const { ok: _ok, ...payload } = JSON.parse(stdout)
    return payload
  }
  const nativeContext = async (source: string) => {
    const payload = JSON.stringify({
      hook_event_name: "SessionStart",
      session_id: "native-product-test",
      cwd: one,
      source,
    })
    const sub = source === "compact" ? "memory-compact" : "product-session"
    const child = Bun.spawn([process.execPath, ...licensed.args, main, "hook", sub], {
      cwd: one,
      env,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    })
    child.stdin.write(payload)
    await child.stdin.end()
    const [exit, stdout] = await Promise.all([child.exited, new Response(child.stdout).text()])
    if (exit !== 0) throw new Error(await new Response(child.stderr).text())
    return JSON.parse(stdout).hookSpecificOutput.additionalContext as string
  }
  try {
    for (const [root, name] of [
      [one, "First booking"],
      [two, "Second booking"],
    ] as const) {
      await mkdir(root)
      const ctx = realCtx({ cwd: root, env })
      await ctx.git.run(root, ["init", "-q"])
      const repo = await resolveRepo(ctx)
      if (!repo.ok) throw new Error(repo.error.message)
      const initialized = await initProductWithLibrary(ctx, repo.data, {
        name,
        brief: `${name} statement`,
      })
      if (!initialized.ok) throw new Error(initialized.error.message)
      const updated = await updateProductDocs(root, {
        principlesMd:
          "## Show the booking name\n- Id: pri_name\n- Check: The booking title has the person's name\n",
      })
      if (!updated.ok) throw new Error(updated.error.message)
    }
    expect((await cli(one, "product", "context", "booking")).name).toBe("First booking")
    const hits = await cli(one, "product", "search", "--kind", "check", "--limit", "1")
    const ref = hits.hits[0].ref
    expect((await cli(one, "product", "read", ref)).text).toBe(
      "The booking title has the person's name",
    )
    for (const reason of ["startup", "resume", "compact"]) {
      const injected = await nativeContext(reason)
      expect(injected).toContain("First booking statement")
      expect(injected).toContain("Show the booking name")
      expect(injected).toContain("product search")
      expect(injected).not.toContain(temp)
    }
    expect((await cli(two, "product", "context")).name).toBe("Second booking")
    await expect(cli(two, "product", "read", ref)).rejects.toThrow()
    const none = join(temp, "none")
    await mkdir(none)
    await realCtx({ cwd: none, env }).git.run(none, ["init", "-q"])
    const answer = { message: "This project has no Product knowledge. Go on without it." }
    for (const command of [
      ["context", "booking"],
      ["search", "booking"],
      ["read", ref],
    ])
      expect(await cli(none, "product", ...command)).toEqual(answer)
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
})
