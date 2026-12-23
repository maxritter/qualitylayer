import { afterAll, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { NATIVE_AGENTS, type NativeAgent } from "../../src/core/agents/ids.ts"
import { readPlanners } from "../../src/core/board/planners.ts"
import { writeConfig } from "../../src/core/config.ts"
import { memCtx } from "../helpers/memCtx.ts"

const root = mkdtempSync(join(tmpdir(), "ql-planners-"))
afterAll(() => rmSync(root, { recursive: true, force: true }))
const command = (folder: string, name: string) => {
  mkdirSync(join(root, folder), { recursive: true })
  const path = join(root, folder, name)
  writeFileSync(path, "#!/bin/sh\n", { mode: 0o755 })
  return path
}

type Row = { path?: string; signedOut?: boolean }

/** An App whose last agent check found these; `path` in the environment holds one more folder. */
async function planners(found: Partial<Record<NativeAgent, Row>>, path = "") {
  const { ctx } = memCtx({ cwd: root, env: { PATH: path } })
  const agents = NATIVE_AGENTS.map((agent) => {
    const row = found[agent]
    return {
      agent,
      status: row?.path ? "available" : "not-found",
      checkedAt: 1,
      path: row?.path ?? null,
      ...(row?.signedOut
        ? { accountCheck: { state: "signed-out", checkedAt: 1, source: `${agent} status` } }
        : {}),
    }
  })
  await ctx.fs.mkdir(ctx.home)
  await ctx.fs.atomicWrite(
    join(ctx.home, "agent-health.json"),
    JSON.stringify({ schema: 1, agents }),
  )
  return ctx
}

test.skipIf(process.platform === "win32")(
  "the Board finds the agents Home does, ready ones first, and says what the others lack",
  async () => {
    const codex = command("app", "codex")
    const outside = await readPlanners(await planners({ codex: { path: codex, signedOut: true } }))
    expect(outside.agents).toEqual(["codex"])
    expect(outside.agentGaps.codex).toBe("signed-out")
    expect(outside.agentGaps["claude-code"]).toBe("not-installed")

    command("on-path", "claude")
    const ctx = await planners(
      { codex: { path: codex, signedOut: true }, pi: { path: join(root, "removed", "pi") } },
      join(root, "on-path"),
    )
    const both = await readPlanners(ctx)
    expect(both.agents).toEqual(["claude-code", "codex"])
    expect(both.agentGaps.pi).toBe("not-installed")

    await writeConfig(ctx, { agents: { "claude-code": { enabled: false } } })
    const off = await readPlanners(ctx)
    expect(off.agents).toEqual(["codex"])
    expect(off.agentGaps["claude-code"]).toBe("turned-off")
  },
)
