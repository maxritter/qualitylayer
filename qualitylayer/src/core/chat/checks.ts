import { join } from "node:path"
import { type Ctx, err, ok } from "../../ctx.ts"
import { readSession, type Task } from "../task/store.ts"
import { chatDocuments } from "./documents.ts"
import { parseChatSlices, sliceCommands } from "./slices.ts"

export async function chatChecks(ctx: Ctx, task: Task, slice?: number) {
  if (slice !== undefined) {
    const docs = await chatDocuments(ctx, task)
    const selected = docs.slices.exists
      ? parseChatSlices(await ctx.fs.readFile(docs.slices.path)).slices.find((s) => s.n === slice)
      : undefined
    if (!selected) return err({ code: "bad_args", message: `No Chat slice ${slice}` })
    return ok({ commands: sliceCommands(selected), execute: false })
  }
  const path = join((await readSession(ctx, task))?.checkout ?? task.repoRoot, "package.json")
  if (!(await ctx.fs.exists(path))) return ok({ commands: [], execute: false })
  try {
    const pkg = JSON.parse(await ctx.fs.readFile(path))
    const manager =
      typeof pkg.packageManager === "string" ? pkg.packageManager.split("@")[0] : "npm"
    const runner = ["bun", "pnpm", "yarn", "npm"].includes(manager) ? manager : "npm"
    const commands = ["test", "lint", "typecheck", "build"]
      .filter((name) => typeof pkg.scripts?.[name] === "string")
      .map((name) => `${runner} run ${name}`)
    return ok({ commands, execute: false })
  } catch {
    return err({ code: "bad_args", message: "The project package.json cannot be read" })
  }
}
