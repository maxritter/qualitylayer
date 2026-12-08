import type { Ctx } from "../../ctx.ts"
import { killProcessTree, nativeCommand } from "../platform.ts"
import { agentBinary } from "./binary.ts"
import { detectAgent } from "./detect.ts"
import { AGENT_NAMES } from "./ids.ts"

/** Pi/Oh My Pi fresh helper keeps native argv and stdin across platforms, including Windows npm shims. */
export async function nativeHelper(ctx: Ctx, args: string[]): Promise<number> {
  if (ctx.env.get("QUALITYLAYER_REVIEW_READ_ONLY") === "1")
    throw new Error("A read-only reviewer cannot start a helper")
  const agent = detectAgent(ctx.env) === "oh-my-pi" ? "oh-my-pi" : "pi"
  const binary = await agentBinary(ctx, agent)
  if (!binary) throw new Error(`${AGENT_NAMES[agent]} is not available for this helper`)
  const child = Bun.spawn(nativeCommand(binary, args), {
    cwd: ctx.env.cwd(),
    env: { ...process.env, PWD: ctx.env.cwd() },
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
  })
  const stop = () => {
    try {
      killProcessTree(child.pid)
    } catch {
      child.kill("SIGKILL")
    }
  }
  process.once("SIGTERM", stop)
  process.once("SIGINT", stop)
  try {
    return await child.exited
  } finally {
    process.off("SIGTERM", stop)
    process.off("SIGINT", stop)
  }
}
