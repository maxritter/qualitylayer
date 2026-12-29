// `ship create`: the App's Create pull request sheet by command. The same facts, the same defaults and
// the same three steps (core/ship/publish.ts), each bound to what the facts showed.

import { resolve } from "node:path"
import { FINAL, readGate } from "../../core/gate/gate-types.ts"
import { WorkflowStateBusy } from "../../core/lock-busy.ts"
import { aboutTask } from "../../core/run/asked-about.ts"
import { personAsked } from "../../core/run/person-asked.ts"
import { withoutPictures } from "../../core/ship/pr-picture-names.ts"
import { type PublishInput, type PublishStep, publishStep } from "../../core/ship/publish.ts"
import {
  canCreatePullRequest,
  configuredReviewersOf,
  defaultTargetBranch,
  draftFirst,
  handOverWords,
  laterWords,
  publicDescription,
  requestPage,
  stepsOf,
  wordCount,
} from "../../core/ship/publish-choices.ts"
import { type PublishFacts, publishFacts } from "../../core/ship/publish-facts.ts"
import { askableSince } from "../../core/ship/publish-gate.ts"
import { APPROVE_BY_WORDS } from "../../core/task/prompt-words.ts"
import type { Task } from "../../core/task/store.ts"
import { titleInFull } from "../../core/task/store-title.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import type { TaskDetail } from "../../server/api.ts"
import { refuseArchived } from "../../server/api-projects.ts"
import { strictArgs } from "./shared.ts"
import { shownTask } from "./ship-status.ts"

export const SHIP_CREATE_USAGE =
  'qualitylayer ship create [--draft | --ready] [--base <branch>] [--branch <new branch>] [--title "<title>"] [--body-file <markdown>] [--no-screenshots] [--message-file <commit message>] [--reviewers <a,b>] --asked "<the person\'s words>"'

const bad = (message: string) => err({ code: "bad_args", message })

type Choices = { values: Record<string, string>; on: (name: string) => boolean }
type Fields = PublishInput & {
  title: string
  body: string
  message: string
  branch: string
  base: string
  draft: boolean
}

function parseChoices(args: string[]): Result<Choices> {
  const parsed = strictArgs(args, SHIP_CREATE_USAGE, {
    values: ["base", "branch", "title", "body-file", "message-file", "reviewers", "asked"],
    switches: ["draft", "ready", "no-screenshots"],
    max: 0,
  })
  if (!parsed.ok) return parsed
  return parsed.data.on("draft") && parsed.data.on("ready")
    ? bad(`usage: ${SHIP_CREATE_USAGE}`)
    : parsed
}

/** The task as its page shows it, once the words that ask for its pull request are the person's. */
async function askedFor(ctx: Ctx, quote: string | undefined) {
  const shown = await shownTask(ctx)
  if (!shown.ok) return shown
  const { task } = shown.data
  const allowed = await personAsked(ctx, {
    quote,
    what: "creates a pull request",
    about: aboutTask(ctx, task),
    since: await askableSince(ctx, task),
    judged: true,
  })
  return allowed.ok ? shown : allowed
}

/** The approved change as the sheet shows it, or why there is nothing to create now. */
async function shownFacts(ctx: Ctx, task: Task, detail: TaskDetail): Promise<Result<PublishFacts>> {
  const open = await refuseArchived(ctx, task, "creating its pull request")
  if (!open.ok) return open
  const { pullRequest } = detail
  const gate = await readGate(ctx, task)
  if (gate?.target === FINAL && gate.decision === "pending" && gate.settled !== true)
    return bad(
      `The change is not approved yet, so nothing was committed or pushed. When the person's words approve it as well, run \`${APPROVE_BY_WORDS}\` first, then this again.`,
    )
  if (!canCreatePullRequest(detail))
    return bad(
      pullRequest
        ? `This task has a pull request already (${pullRequest.state}): ${pullRequest.url}`
        : "This task has no change to open a pull request for.",
    )
  const facts = await publishFacts(ctx, task)
  const blocked = facts.ok ? facts.data.blocked : undefined
  if (!blocked) return facts
  const way =
    blocked.since || blocked.review
      ? ` Show the person what changed. Once they approve it in this chat, run \`${APPROVE_BY_WORDS}\`, then this again.`
      : ""
  return bad(`${blocked.why} Nothing was committed or pushed.${way}`)
}

/** What the two files hold; undefined for one that is not named, null when one cannot be read. */
async function filesOf(ctx: Ctx, { values }: Choices) {
  const read = async (name: string) => {
    const path = values[name]
    if (path === undefined) return undefined
    const text = await ctx.fs.readFile(resolve(ctx.env.cwd(), path))
    return text.replace(/\r\n/g, "\n").trim()
  }
  try {
    return { body: await read("body-file"), message: await read("message-file") }
  } catch {
    return null
  }
}

/** What the sheet's fields would hold, with the ones the command names in their place. */
async function fieldsOf(
  ctx: Ctx,
  detail: TaskDetail,
  facts: PublishFacts,
  choices: Choices,
): Promise<Result<Fields>> {
  const { values, on } = choices
  const files = await filesOf(ctx, choices)
  if (files === null) return bad("The description or commit message file could not be read.")
  const drafted = on("no-screenshots") ? undefined : facts.pictured?.body
  const written = files.body ?? drafted ?? detail.prDescription ?? ""
  const body = publicDescription(on("no-screenshots") ? withoutPictures(written) : written)
  if (files.body !== undefined && publicDescription(files.body) !== files.body)
    return bad("The description holds QualityLayer's private Ship section. Remove it first.")
  const fields = {
    message: files.message ?? facts.message,
    branch: values.branch ?? facts.branch,
    title: (values.title ?? titleInFull(detail.title, detail.request ?? "")).trim(),
    body,
    draft: on("draft") || (!on("ready") && draftFirst(detail).draft),
    base: values.base ?? defaultTargetBranch(detail),
    reviewers: values.reviewers?.split(",") ?? configuredReviewersOf(detail),
  }
  const problem = fieldProblem(detail, facts, fields)
  return problem === undefined ? ok(fields) : bad(problem)
}

/** The first thing the sheet would not send, in words. */
function fieldProblem(
  detail: TaskDetail,
  facts: PublishFacts,
  { message, branch, title, body, draft }: Fields,
): string | undefined {
  const policy = draftFirst(detail)
  const most = detail.prPolicy?.maxWords ?? Number.POSITIVE_INFINITY
  const longest = detail.factoryRun?.pinnedSpec.pr?.text?.titleMaxLength ?? Number.POSITIVE_INFINITY
  const create = facts.how === "create"
  const problems: [boolean, string][] = [
    [
      policy.locked && draft !== policy.draft,
      `This factory opens its pull requests ${policy.draft ? "as drafts" : "ready"}.`,
    ],
    [
      create && wordCount(body) > most,
      `This factory allows ${most} words in a description; this one has ${wordCount(body)}.`,
    ],
    [
      create && title.length > longest,
      `This factory allows ${longest} characters in a title; this one has ${title.length}. Give a shorter one with --title.`,
    ],
    [
      !facts.newBranch && branch !== facts.branch,
      `The change is on ${facts.branch} already; --branch names a branch still to create.`,
    ],
    [facts.files.length > 0 && message === "", "The commit needs a message."],
    [
      create && [title, body].includes(""),
      "The pull request needs a title and a description (--title, --body-file).",
    ],
  ]
  return problems.find(([wrong]) => wrong)?.[1]
}

const DONE: Record<PublishStep, string> = {
  commit: "Committed",
  push: "Pushed",
  create: "Created the pull request",
}

type Outcome = { done: PublishStep[]; commit?: string; url?: string | null; note?: string }

/** The steps one after the other; the first that stops ends the command and says where things stand. */
async function takeSteps(
  ctx: Ctx,
  task: Task,
  facts: PublishFacts,
  input: PublishInput,
): Promise<Result<Outcome>> {
  const made: Outcome = { done: [] }
  const { revision, to } = facts
  const stopped = (...why: (string | undefined)[]) =>
    bad([...made.done.map((each) => `${DONE[each]}.`), ...why].filter(Boolean).join("\n"))
  for (const step of stepsOf(facts)) {
    const commit = made.commit ?? ""
    const result = await publishStep(ctx, task, step, { ...input, revision, to, commit })
    if (!result.ok) return stopped(result.error.message)
    const { data } = result
    if (!data.done) return stopped(`${data.why}. ${data.state}`, data.output)
    made.done.push(step)
    if (step === "commit" && "commit" in data) made.commit = data.commit
    if ("url" in data) {
      made.url = data.url
      if (data.note) made.note = data.note
    }
  }
  return ok(made)
}

export async function shipCreateCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const choices = parseChoices(args)
  if (!choices.ok) return choices
  const shown = await askedFor(ctx, choices.data.values.asked)
  if (!shown.ok) return shown
  const { task, detail } = shown.data
  const facts = await shownFacts(ctx, task, detail)
  if (!facts.ok) return facts
  const fields = await fieldsOf(ctx, detail, facts.data, choices.data)
  return fields.ok ? create(ctx, task, facts.data, fields.data) : fields
}

async function create(
  ctx: Ctx,
  task: Task,
  facts: PublishFacts,
  fields: Fields,
): Promise<Result<unknown>> {
  try {
    const made = await takeSteps(ctx, task, facts, fields)
    if (!made.ok) return made
    const created = made.data.done.includes("create")
    const { title, body } = fields
    return ok({
      task: task.slug,
      created,
      ...made.data,
      // The request is opened elsewhere: what the sheet lets the person copy.
      ...(created
        ? {}
        : {
            why: handOverWords(facts),
            open: requestPage({ ...facts, branch: fields.branch }, fields.base),
            title,
            body,
          }),
      ...(facts.later ? { left_out: laterWords(facts.later.commits.length) } : {}),
    })
  } catch (cause) {
    if (!(cause instanceof WorkflowStateBusy)) throw cause
    return err({ code: "held", message: "This pull request is being created already." })
  }
}
