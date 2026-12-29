import { resolve } from "node:path"
import { buildChat, stopChatSlice } from "../../core/chat/build.ts"
import { chatChecks } from "../../core/chat/checks.ts"
import { saveChatPlan } from "../../core/chat/documents.ts"
import { promoteChat } from "../../core/chat/promote.ts"
import { reviewChat, saveChatReview } from "../../core/chat/review.ts"
import { renameTask } from "../../core/task/rename.ts"
import type { Task } from "../../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { requireTask } from "./shared.ts"

const usage = (command: string) =>
  err({ code: "bad_args" as const, message: `usage: qualitylayer chat ${command}` })

export async function chatCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const found = await requireTask(ctx)
  if (!found.ok) return found
  const task = found.data
  if (task.type !== "chat" || task.stage !== "chat")
    return err({ code: "bad_args", message: "This command needs an active Chat" })
  const [command, ...input] = args
  const handlers: Record<
    string,
    (ctx: Ctx, task: Task, args: string[]) => Promise<Result<unknown>>
  > = { plan, build, check, review, promote, rename }
  const handler =
    command !== undefined && Object.hasOwn(handlers, command) ? handlers[command] : undefined
  return handler
    ? handler(ctx, task, input)
    : usage("plan save | build | check | review | promote | rename")
}

/** `rename "<title>"`: the Chat's short title, written by the agent after its first reply. */
async function rename(ctx: Ctx, task: Task, args: string[]) {
  const [title] = args
  if (args.length !== 1 || title === undefined) return usage('rename "<title>"')
  return renameTask(ctx, task, title)
}

async function check(ctx: Ctx, task: Task, args: string[]) {
  if (!args.length) return chatChecks(ctx, task)
  if (args.length === 2 && args[0] === "--slice" && /^[1-9]\d*$/.test(args[1] ?? ""))
    return chatChecks(ctx, task, Number(args[1]))
  return usage("check [--slice <n>]")
}

/** `promote --type feature|bugfix [--from-saved-plan]`: Convert to task, at the Plan, or from chat-plan.md. */
async function promote(ctx: Ctx, task: Task, args: string[]) {
  const fromSavedPlan = args.includes("--from-saved-plan")
  const rest = args.filter((arg) => arg !== "--from-saved-plan")
  const shape = "promote --type feature|bugfix [--from-saved-plan]"
  if (rest.length !== 2 || rest[0] !== "--type") return usage(shape)
  const type = rest[1]
  if (type !== "feature" && type !== "bugfix") return usage(shape)
  const promoted = await promoteChat(ctx, task, type, { fromSavedPlan })
  return promoted.ok ? ok({ ...promoted.data, task: promoted.data.task.slug }) : promoted
}

async function plan(ctx: Ctx, task: Task, args: string[]): Promise<Result<unknown>> {
  const [action, option, value] = args
  if (
    args.length !== 3 ||
    action !== "save" ||
    !["--file", "--text"].includes(option ?? "") ||
    value === undefined
  )
    return usage("plan save --file <markdown> | --text <markdown>")
  if (option === "--text") return saveChatPlan(ctx, task, value)
  const input = await readInput(ctx, value)
  return input.ok ? saveChatPlan(ctx, task, input.data) : input
}

async function build(ctx: Ctx, task: Task, args: string[]): Promise<Result<unknown>> {
  if (!args.length) return buildChat(ctx, task)
  const [option, value] = args
  if (args.length === 2 && option === "--stop" && /^[1-9]\d*$/.test(value ?? ""))
    return stopChatSlice(ctx, task, Number(value))
  if (args.length !== 2 || option !== "--file" || value === undefined)
    return usage("build [--file <outline-markdown> | --stop <slice>]")
  const input = await readInput(ctx, value)
  return input.ok ? buildChat(ctx, task, input.data) : input
}

async function review(ctx: Ctx, task: Task, args: string[]): Promise<Result<unknown>> {
  if (!args.length) return reviewChat(ctx, task)
  const [done, idOption, id, reportOption, report] = args
  if (args.length !== 5 || id === undefined || report === undefined)
    return usage("review [--done --id <id> --report <file>]")
  if (done !== "--done" || idOption !== "--id" || reportOption !== "--report")
    return usage("review [--done --id <id> --report <file>]")
  const input = await readInput(ctx, report)
  return input.ok ? saveChatReview(ctx, task, id, input.data) : input
}

async function readInput(ctx: Ctx, file: string): Promise<Result<string>> {
  try {
    if (!ctx.fs.readRegularFile) throw new Error("Safe local file reads are unavailable")
    const path = resolve(ctx.env.cwd(), file)
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      await ctx.fs.readRegularFile(path, 2_000_000),
    )
    return { ok: true, data: text }
  } catch {
    return err({ code: "bad_args", message: "Read one local Markdown file (at most 2 MB)" })
  }
}
