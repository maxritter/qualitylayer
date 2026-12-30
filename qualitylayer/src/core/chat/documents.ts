import { join } from "node:path"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { isArchived } from "../task/archive.ts"
import { loadTask, type Task } from "../task/store.ts"

const PLAN = "chat-plan.md"
export const chatPlanPath = (task: Pick<Task, "dir">) => join(task.dir, PLAN)

export const chatLock = (task: Pick<Task, "runtimeDir">) => join(task.runtimeDir, "chat.lock")

export async function currentChat(ctx: Ctx, task: Task): Promise<Task | null> {
  const current = await loadTask(
    ctx,
    { root: task.repoRoot, id: task.repoId, commonDir: "" },
    task.slug,
  )
  return current?.stage === "chat" && current.type === "chat" && !(await isArchived(ctx, current))
    ? current
    : null
}

// Until version 17: `chat-slices.md` is the outline a Chat build of 16.0 worked from; it still opens.
export const isChatDocument = (name: string): boolean => name === PLAN || name === "chat-slices.md"

/** The Markdown files a Chat's page lists. */
export async function chatDocuments(ctx: Ctx, task: Pick<Task, "dir">) {
  const document = async (name: string, label: string) => ({
    name,
    label,
    exists: await ctx.fs.exists(join(task.dir, name)),
  })
  // Until version 17: `chat-slices.md`, as above.
  const outline = await document("chat-slices.md", "Chat slices")
  return [await document(PLAN, "Chat plan"), ...(outline.exists ? [outline] : [])]
}

export async function saveChatPlan(
  ctx: Ctx,
  task: Task,
  text: string,
): Promise<Result<{ path: string; name: string }>> {
  if (!text.trim()) return err({ code: "bad_args", message: "The Chat plan is empty" })
  return ctx.fs.withLock(chatLock(task), async () => {
    if (!(await currentChat(ctx, task)))
      return err({ code: "bad_args", message: "This command needs an active Chat" })
    const path = chatPlanPath(task)
    await ctx.fs.atomicWrite(path, text)
    return ok({ path, name: PLAN })
  })
}
