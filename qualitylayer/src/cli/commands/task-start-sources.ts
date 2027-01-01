// What a `qualitylayer task start` begins from: the person's words, a ticket link, or their own plan.

import { ARTIFACT_NAME } from "../../core/artifact/format.ts"
import type { Go } from "../../core/next/from-page.ts"
import { typedAs } from "../../core/run/asked-to-loosen.ts"
import { askedInChat, whoDecides } from "../../core/run/person-asked.ts"
import type { OriginalSource } from "../../core/task/adoption.ts"
import type { TaskType } from "../../core/task/store.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { readStart, type SharedStart } from "../../server/task-design.ts"
import { readSource } from "./open-shared-args.ts"
import type { ParsedTaskStart } from "./task-start-args.ts"
import { bad, START_USAGE } from "./task-start-usage.ts"

/** `--design`: the page someone shared that the task builds from, by its link or its file. */
export type DesignFlag = { source: string; password: boolean }
/** The page as it was read, and whole: a start on the server takes the file along. */
export type StartDesign = { start: SharedStart; html: string }

export function designFlag(flags: Record<string, string | true>): Result<DesignFlag | undefined> {
  const { design } = flags
  const password = flags["password-stdin"] === true
  if (design === undefined)
    return password
      ? bad(`--password-stdin goes with --design <link>. ${START_USAGE}`)
      : ok(undefined)
  if (design === true) return bad(`--design takes the link or the .html file. ${START_USAGE}`)
  const other = ["from", "from-plan"].find((name) => flags[name] !== undefined)
  const buildsNothing = flags.type === "chat" || flags.type === "review"
  if (other !== undefined || buildsNothing)
    return bad(
      `A feature or a bug fix builds from one shared page: drop ${other ? `--${other}` : "--type"} or --design. ${START_USAGE}`,
    )
  return ok({ source: design, password })
}

export async function readDesign(
  ctx: Ctx,
  design: DesignFlag | undefined,
  readStdin: () => Promise<Uint8Array>,
): Promise<Result<StartDesign | undefined>> {
  if (design === undefined) return ok(undefined)
  const html = await readSource(ctx, design, readStdin)
  if (!html.ok) return html
  const start = await readStart(html.data)
  return start.ok ? ok({ start: start.data, html: html.data }) : start
}

function validateSources(
  said: string,
  { from, "from-plan": fromPlan, design }: Record<string, string | true>,
): Result<null> {
  if (from === true || (from !== undefined && fromPlan !== undefined))
    return bad(
      `--from takes one ticket link, and a task starts from a link or from a plan, not both. ${START_USAGE}`,
    )
  const missingAll = said === "" && [from, fromPlan, design].every((source) => source === undefined)
  const planWithWords = fromPlan !== undefined && said !== ""
  if (fromPlan === true || missingAll || planWithWords) {
    return bad(
      fromPlan === undefined
        ? START_USAGE
        : `--from-plan takes the plan only: put your words in the plan, or name the task with --title. ${START_USAGE}`,
    )
  }
  return ok(null)
}

export async function readOriginalSource(
  fromPlan: string | true | undefined,
  readStdin: () => Promise<Uint8Array>,
): Promise<Result<OriginalSource | undefined>> {
  if (typeof fromPlan !== "string") return ok(undefined)
  try {
    return ok(
      fromPlan === "-"
        ? { kind: "pasted", bytes: await readStdin() }
        : ARTIFACT_NAME.test(fromPlan)
          ? { kind: "artifact", name: fromPlan }
          : { kind: "file", path: fromPlan },
    )
  } catch (cause) {
    return bad(
      cause instanceof Error ? cause.message : "The original plan could not be read from stdin.",
    )
  }
}

/**
 * "Build it", said of the page a start in this session names: the person's message, checked before
 * there is a task. Undefined where no words are quoted for it, or a person types the command themselves.
 */
export async function saidOfPage(
  ctx: Ctx,
  { source, asked: quote, typed, plan }: ParsedTaskStart,
): Promise<Result<Go | undefined>> {
  if (source === undefined || quote === undefined || plan) return ok(undefined)
  const what = "approves the page a task builds"
  const chat = whoDecides(ctx, what)
  if (!chat.ok || chat.data === null) return chat.ok ? ok(undefined) : chat
  const command = typedAs(["task", "start", ...typed])
  const said = await askedInChat(ctx, chat.data, { quote, what, command, judged: true })
  return said.ok ? ok({ said: said.data, chat: chat.data }) : said
}

/** A review takes a pull request link, or nothing for the current branch; other tasks check their sources. */
export function validateTypeSources(
  said: string,
  flags: Record<string, string | true>,
  chosenType: TaskType,
): Result<null> {
  if (chosenType !== "review") return validateSources(said, flags)
  const extra = ["from", "from-plan", "planners", "plan", "agent"].find(
    (name) => flags[name] !== undefined,
  )
  return extra === undefined
    ? ok(null)
    : bad(`A review takes a pull request link or nothing: drop --${extra}. ${START_USAGE}`)
}
