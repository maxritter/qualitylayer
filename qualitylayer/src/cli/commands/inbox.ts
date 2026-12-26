// `qualitylayer inbox [list | show [slug] | comment [slug] --text "..." [--doc <file>] [--quote "..."]
//   | resolve [slug] <id...> --answer "..." | approve [slug] | changes [slug] --remark "..."]`
// Thin, idempotent CLI over plain git task folders (`plan.md`, `.html` mockups, `.mmd` diagrams).

import {
  commentInboxTask,
  inspectInboxTask,
  listInbox,
  resolveInboxComments,
  resolveInboxTask,
} from "../../core/inbox/inbox.ts"
import { ownValue } from "../../core/own-value.ts"
import { type Ctx, err, type Result } from "../../ctx.ts"
import { decideGateCmd } from "./gate-decide.ts"
import { parseArgs } from "./shared.ts"

export const INBOX_USAGE = [
  "usage: qualitylayer inbox [list]",
  "  qualitylayer inbox show [slug]",
  '  qualitylayer inbox comment [slug] --text "<words>" [--doc <file>] [--quote "<anchor>"]',
  '  qualitylayer inbox resolve [slug] <id...> --answer "<words>"',
  '  qualitylayer inbox approve [slug] [--asked "<the person\'s words>"] · inbox changes [slug] --remark "<words>"',
].join("\n")

type Flags = Record<string, string | true>
const str = (value: string | true | undefined): string | undefined =>
  typeof value === "string" ? value : undefined

function handleComment(
  ctx: Ctx,
  rest: string[],
  flags: Flags,
): Promise<Result<unknown>> | Result<unknown> {
  const text = str(flags.text) ?? ""
  if (!text.trim()) return err({ code: "bad_args", message: INBOX_USAGE })
  return commentInboxTask(ctx, {
    slug: rest[0],
    doc: str(flags.doc),
    text,
    quote: str(flags.quote),
  })
}

const COMMENT_ID = /^c\d+(?:-[a-z0-9]+)?$/i

function handleResolve(
  ctx: Ctx,
  rest: string[],
  flags: Flags,
): Promise<Result<unknown>> | Result<unknown> {
  if (rest.length === 0) return err({ code: "bad_args", message: INBOX_USAGE })
  const scopedTask = ctx.invocationTask ?? ctx.env.get("QUALITYLAYER_TASK")?.trim()
  const hasSlug = !scopedTask && rest.length >= 2 && !COMMENT_ID.test(rest[0] ?? "")
  return resolveInboxComments(ctx, {
    slug: hasSlug ? rest[0] : undefined,
    ids: hasSlug ? rest.slice(1) : rest,
    answer: str(flags.answer) ?? "Resolved.",
  })
}

/**
 * An approval or change request from the Inbox: `gate decide` on the
 * named task, so one rule says who decides. Only a person approves: at a terminal of their own, in
 * the App, or in their words in the agent's chat (`asked`).
 */
async function decideInboxGate(
  ctx: Ctx,
  input: { slug?: string; decision: "approved" | "changes"; remark?: string; asked?: string },
): Promise<Result<unknown>> {
  const found = await resolveInboxTask(ctx, input.slug)
  if (!found.ok) return found
  const args =
    input.decision === "approved"
      ? ["approve"]
      : ["changes", ...(input.remark ? [input.remark] : [])]
  return decideGateCmd(
    ctx,
    found.data,
    input.asked !== undefined ? [...args, "--asked", input.asked] : args,
  )
}

const SUB_HANDLERS: Record<
  string,
  (ctx: Ctx, rest: string[], flags: Flags) => Promise<Result<unknown>> | Result<unknown>
> = {
  list: (ctx) => listInbox(ctx),
  show: (ctx, rest) => inspectInboxTask(ctx, rest[0]),
  comment: handleComment,
  resolve: handleResolve,
  approve: (ctx, rest, flags) =>
    decideInboxGate(ctx, { slug: rest[0], decision: "approved", asked: str(flags.asked) }),
  changes: (ctx, rest, flags) =>
    decideInboxGate(ctx, {
      slug: rest[0],
      decision: "changes",
      remark: str(flags.remark),
      asked: str(flags.asked),
    }),
}

export async function inboxCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const { positional, flags } = parseArgs(args, [
    "doc",
    "text",
    "quote",
    "answer",
    "remark",
    "asked",
  ])
  const [sub = "list", ...rest] = positional
  const handler = ownValue(SUB_HANDLERS, sub)
  return handler ? handler(ctx, rest, flags) : err({ code: "bad_args", message: INBOX_USAGE })
}
