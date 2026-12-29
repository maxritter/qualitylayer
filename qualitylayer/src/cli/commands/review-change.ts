// What the App's Verify page offers on a change under review, by command: the commit to review when
// Verify lost track of the build (`review candidates`, `review choose`), one more reviewer (`review
// ask`), and the findings and what the person does with each (`review findings`, `review finding`).

import { QUOTED } from "../../core/quoted.ts"
import {
  type ReviewCandidateChoice,
  readReviewCandidates,
  selectReviewCandidate,
} from "../../core/review-candidate.ts"
import type { Task } from "../../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { postAnotherReview, reviewFindingsOf, settleFinding } from "../../server/api.ts"
import { taskChangedPaths } from "../../server/api-changes.ts"
import { requireTask, strictArgs, withTask } from "./shared.ts"
import { decidedTask } from "./task-lifecycle.ts"

const CANDIDATES = "review candidates [<task>]"
const CHOOSE =
  'review choose <head> [--checkout <folder>] [--shared] --asked "<the person\'s words>"'
const ASK = "review ask [--file <path>]"
const FINDINGS = "review findings"
const FINDING = 'review finding <id> --adopt | --dismiss "<reason>" --asked "<the person\'s words>"'

export const REVIEW_CHANGE_USAGE = [CANDIDATES, CHOOSE, ASK, FINDINGS, FINDING].join(" · ")

const usageOf = (line: string) => `qualitylayer ${line}`
const bad = (message: string) => err({ code: "bad_args", message })
const idOf = (task: Task) => `${task.repoId}~${task.slug}`

const choiceLine = (choice: ReviewCandidateChoice): string =>
  `${choice.head.slice(0, 12)}  ${choice.branch ?? "detached HEAD"}  ${choice.subject}  ${choice.checkout}${choice.shared ? "  (holds other work too)" : ""}`

async function candidatesCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = strictArgs(args, usageOf(CANDIDATES), {})
  if (!parsed.ok) return parsed
  const [name] = parsed.data.words
  const task = await requireTask(name ? withTask(ctx, name) : ctx)
  if (!task.ok) return task
  const { version: _version, ...state } = await readReviewCandidates(ctx, task.data)
  const chosen = state.selected
  const lines = [
    chosen && `Chosen: ${choiceLine(chosen)}${chosen.state === "stale" ? "  (changed since)" : ""}`,
    ...state.choices.map(choiceLine),
    state.choices.length === 0 && !chosen && "There is no review commit to choose for this task.",
  ].filter((line): line is string => typeof line === "string")
  return { ok: true, data: { task: task.data.slug, ...state }, terminalText: lines.join("\n") }
}

type Named = { head: string; checkout: string | undefined; shared: boolean }

/**
 * The one choice a commit names, by its first characters and, when several checkouts hold it, the
 * folder. A checkout that holds other work too needs the person's yes to that (`shared`).
 */
function choiceOf(
  choices: ReviewCandidateChoice[],
  { head, checkout, shared }: Named,
): Result<ReviewCandidateChoice> {
  const [found, other] = choices.filter(
    (choice) =>
      choice.head.startsWith(head.toLowerCase()) &&
      (checkout === undefined || choice.checkout === checkout),
  )
  if (found === undefined)
    return bad(`No review candidate ${head}. \`qualitylayer review candidates\` lists them.`)
  if (other !== undefined)
    return bad(
      `${head} names several candidates. Give more of the commit, or its folder with --checkout.`,
    )
  return found.shared && !shared
    ? bad(
        `${found.checkout} also holds other work, and the review would cover it. When the person agrees to that, add --shared.`,
      )
    : ok(found)
}

function parseChoose(args: string[]): Result<Named & { asked: string | undefined }> {
  const parsed = strictArgs(args, usageOf(CHOOSE), {
    values: ["checkout", "asked"],
    switches: ["shared"],
  })
  if (!parsed.ok) return parsed
  const { words, values, on } = parsed.data
  const head = words[0] ?? ""
  return /^[0-9a-f]{7,64}$/i.test(head)
    ? ok({ head, checkout: values.checkout, shared: on("shared"), asked: values.asked })
    : bad(`usage: ${usageOf(CHOOSE)} (at least 7 characters of the commit)`)
}

async function chooseCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const named = parseChoose(args)
  if (!named.ok) return named
  const task = await decidedTask(ctx, named.data.asked, "chooses the commit to review")
  if (!task.ok) return task
  const state = await readReviewCandidates(ctx, task.data)
  const choice = choiceOf(state.choices, named.data)
  if (!choice.ok) return choice
  const { checkout, branch, head, shared } = choice.data
  const selected = await selectReviewCandidate(ctx, task.data, {
    version: state.version,
    checkout,
    branch,
    head,
    acknowledgeShared: shared,
  })
  if (!selected.ok) return selected
  return ok({
    task: task.data.slug,
    selected: selected.data.selected,
    message: `The review covers ${head.slice(0, 12)}. Go on with \`qualitylayer verify judge --task ${task.data.slug}\`.`,
  })
}

async function askCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = strictArgs(args, usageOf(ASK), { values: ["file"], max: 0 })
  if (!parsed.ok) return parsed
  const task = await requireTask(ctx)
  if (!task.ok) return task
  const { file } = parsed.data.values
  const changed = file === undefined ? null : await taskChangedPaths(ctx, task.data)
  if (file !== undefined && changed !== null && !changed.includes(file))
    return bad(`${file} is not in the change. Name a changed file by its path in the repository.`)
  const started = await postAnotherReview(ctx, idOf(task.data), parsed.data.values)
  if (!started.ok) return started
  const { run } = started.data
  return ok({
    task: task.data.slug,
    run,
    message: `${run.by} reviews ${run.file ?? "the whole change"}. \`qualitylayer review findings --task ${task.data.slug}\` shows what it found.`,
  })
}

async function findingsCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = strictArgs(args, usageOf(FINDINGS), { max: 0 })
  if (!parsed.ok) return parsed
  const task = await requireTask(ctx)
  if (!task.ok) return task
  const { findings, reviewers } = await reviewFindingsOf(ctx, task.data)
  const lines = [
    ...reviewers.flatMap((run) => [
      `${run.by} on ${run.file ?? "the whole change"}: ${run.state}${run.reason ? ` (${run.reason})` : ""}`,
      ...(run.leftOut ?? []).map(
        ({ what, why }) => `  not on a line of the change: ${what} (${why})`,
      ),
    ]),
    ...findings.map(
      (each) =>
        `${each.id}  ${each.file}:${each.line}  ${each.disposition?.kind ?? each.state}  ${each.by}: ${each.what}`,
    ),
    findings.length === 0 && "No findings on lines of the change.",
  ].filter((line): line is string => line !== false)
  return {
    ok: true,
    data: { task: task.data.slug, about: QUOTED, reviewers, findings },
    terminalText: lines.join("\n"),
  }
}

async function findingCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = strictArgs(args, usageOf(FINDING), {
    values: ["dismiss", "asked"],
    switches: ["adopt"],
  })
  if (!parsed.ok) return parsed
  const { words, values, on } = parsed.data
  const [id] = words
  const reason = values.dismiss?.trim()
  if (!id || on("adopt") === Boolean(reason)) return bad(`usage: ${usageOf(FINDING)}`)
  const task = await decidedTask(ctx, values.asked, "settles a finding")
  if (!task.ok) return task
  const settled = await settleFinding(
    ctx,
    idOf(task.data),
    id,
    reason ? { kind: "dismissed", reason } : { kind: "adopted" },
  )
  if (!settled.ok) return settled
  return ok({
    task: task.data.slug,
    finding: settled.data.findings.find((each) => each.id === id),
    message: reason
      ? "Dismissed; the reason is kept as a project lesson."
      : "Taken up as the person's change request on that line. It goes out when they ask for changes on the final review.",
  })
}

export const REVIEW_CHANGE_VERBS: Record<
  string,
  (ctx: Ctx, args: string[]) => Promise<Result<unknown>>
> = {
  candidates: candidatesCmd,
  choose: chooseCmd,
  ask: askCmd,
  findings: findingsCmd,
  finding: findingCmd,
}
