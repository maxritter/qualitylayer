// What a reviewer `done` hands out is told: the job, what was agreed, the change, the proof there is
// and how it hands in its answer. On a second look: what failed, what changed since, and nothing else.

import type { Ctx } from "../../ctx.ts"
import { briefText, type Helper, withBriefFiles } from "../briefs.ts"
import { briefInvocation } from "../briefs-command.ts"
import { scanBrief } from "../code-quality/scanners/scan.ts"
import { readTaskScans } from "../code-quality/scanners/task-scans.ts"
import { reviewFocus } from "../factory-runtime/verify-stage.ts"
import { buildBase } from "../git/base.ts"
import { leftOutWords } from "../git/left-out.ts"
import { otherWork, taskDiffCommand, taskFiles } from "../git/task-change.ts"
import { staff } from "../helper-staff.ts"
import { helperLines } from "../helpers.ts"
import { quotedBlock } from "../quoted.ts"
import { shellQuote } from "../shell.ts"
import { type Task, taskDocPath } from "../task/store.ts"
import { type PointProof, pointStates } from "./points.ts"
import { BUILT_HERE, type Review } from "./reviews.ts"
import type { Handout } from "./types.ts"

export type OwnBrief = { review: Review; name: string; moved?: string[] }

const MINUTES = { first: 10, again: 5 }
/** A longer agreement is named by its file. */
const AGREEMENT_MAX = 12_000
const FILES_NAMED = 200

/** What every reviewer keeps to while it works, one that only reads code or one that runs it. */
export const REVIEW_RULES =
  "Give every command a time limit and no wait for input. Stop each server you start by its own process id, never by name. Delete only your own temporary folder, by its literal path. Commit nothing, and run no other `qualitylayer` command: the session goes on once you have ended."

/** How an answer is handed in: once, by the reviewer itself, under the id of its review. */
export async function answerSection(
  ctx: Ctx,
  task: Task,
  id: string,
  { points, rated }: { points: boolean; rated: boolean },
): Promise<string> {
  const command = (await briefInvocation(ctx)).map(shellQuote).join(" ")
  return [
    "## Hand in your answer",
    "Once, in plain text, when you are done:",
    [
      "```sh",
      `${command} verdict ${id} --task ${task.slug} <<'QL_ANSWER'`,
      ...(points
        ? [
            "1 pass: <what you ran and saw>",
            "2 fail: <what you ran and saw>",
            "3 person: <what only the person can check, as a question>",
          ]
        : []),
      `bug ${rated ? "<critical|high|medium|low> " : ""}<file>:<line> <what triggers it, what goes wrong, how to see it>`,
      "note <anything else worth a line>",
      "QL_ANSWER",
      "```",
    ].join("\n"),
    `One line for each${points ? " point and each" : ""} bug; without one, write \`bugs: none\`. ${points ? "A point you could not check gets `not checked` and why. " : ""}Where your shell has no \`<<\`, put the text in a file outside the repository and add \`--file <path>\`.`,
  ].join("\n\n")
}

function proofLine(proof: PointProof): string | null {
  if (proof.by === "reviewer") return null
  const old = proof.current ? "" : ", older than the code"
  return proof.by === "command"
    ? `\`${proof.command}\` exited ${proof.exit ?? "without a result"}${old}`
    : `\`${proof.file}\`${proof.by === "file" ? " (brought by the agent, not checked)" : ""}${old}`
}

/** What was agreed: the plan itself on the first look, its points alone on a second one. */
async function agreementSection(ctx: Ctx, task: Task, { review, moved }: OwnBrief) {
  const path = taskDocPath(task, "plan")
  const text = await ctx.fs.readFile(path).catch(() => "")
  const whole = moved === undefined && text !== "" && text.length <= AGREEMENT_MAX
  const states = review.points.length > 0 ? await pointStates(ctx, task) : []
  const lines = review.points.map(({ n, outcome }) => {
    const proof = states.find(({ point }) => point.n === n)?.proof ?? []
    const shown = proof.flatMap((each) => proofLine(each) ?? []).join("; ") || "nothing"
    return whole ? `${n}. ${shown}` : `${n}. ${outcome}\n   Recorded so far: ${shown}`
  })
  return [
    `## What was agreed\n\n${whole ? quotedBlock(text) : `\`${path}\``}`,
    ...(lines.length > 0
      ? [
          `## ${whole ? "Recorded so far, by point of Done means" : "Rule on these points"}\n\n${quotedBlock(lines.join("\n"))}`,
        ]
      : []),
  ]
}

const listed = (files: readonly string[]): string =>
  [
    ...files.slice(0, FILES_NAMED).map((file) => `- \`${file}\``),
    ...(files.length > FILES_NAMED ? [`- and ${files.length - FILES_NAMED} more`] : []),
  ].join("\n")

async function changeSection(ctx: Ctx, task: Task, { review, moved }: OwnBrief): Promise<string> {
  const base = (await buildBase(ctx, task).catch(() => null)) ?? "HEAD"
  const all = Object.keys(review.files)
  if (moved === undefined) {
    const out = leftOutWords((await taskFiles(ctx, task)).out)
    return `## The change\n\nRepository \`${task.repoRoot}\`, \`${await taskDiffCommand(ctx, task, base)}\`.\n\n${listed(all)}${out === "" ? "" : `\n\nBeside it, uncommitted:\n\n${quotedBlock(out)}`}`
  }
  const rest = all.filter((path) => !moved.includes(path) && !path.startsWith("/"))
  const diff = await taskDiffCommand(ctx, task, base, [...(await otherWork(ctx, task)), ...rest])
  return [
    "## This is a second look",
    "The whole change was read before. Look at what failed then, at the points above and at what was changed since; everything else stands. A new bug counts when it is in those files or of a kind that failed.",
    ...(review.again?.length
      ? [`What failed:\n\n${quotedBlock(review.again.map((text) => `- ${text}`).join("\n"))}`]
      : []),
    moved.length === 0
      ? `No code changed since. Repository \`${task.repoRoot}\`.`
      : `Repository \`${task.repoRoot}\`. Changed since, as they differ from before this task (\`${diff}\`):\n\n${listed(moved)}`,
  ].join("\n\n")
}

export async function briefOf(ctx: Ctx, task: Task, own: OwnBrief): Promise<Helper> {
  const { review } = own
  const security = review.seat === "security"
  const first = own.moved === undefined
  const scans = security ? await readTaskScans(ctx, task) : null
  const parts = [
    briefText(security ? "quality-security" : "judge"),
    task.type === "bugfix" && !security && first
      ? "**This fixes a bug.** See that it failed before (a test that fails without the fix), and that the cause is fixed, not only what it showed."
      : "",
    ...(await agreementSection(ctx, task, own)),
    await changeSection(ctx, task, own),
    scans === null ? "" : scanBrief(scans),
    (await reviewFocus(ctx, task, security ? ["security"] : ["code", "independent"])) ?? "",
    `## Rules\n\n${REVIEW_RULES}`,
    await answerSection(ctx, task, review.id, {
      points: review.points.length > 0,
      rated: security,
    }),
  ]
  return {
    role: security ? "security" : "judge",
    id: review.helper,
    when: "start",
    minutes: first ? MINUTES.first : MINUTES.again,
    ...(first ? {} : { effort: "medium" }),
    brief: parts.filter((part) => part !== "").join("\n\n"),
    fallback: "",
  }
}

const nameOf = (helper: Pick<Helper, "role" | "id" | "name">): string =>
  helper.role === "judge"
    ? "Independent review"
    : helper.role === "security"
      ? "Security review"
      : (helper.name ?? helper.id ?? "Review")

/**
 * The briefs as files, each with the model and effort its reviewer runs on, and how this agent starts
 * one. Where Settings keep helpers in this session, it reads the briefs itself and says so in the record.
 */
export async function fileBriefs(
  ctx: Ctx,
  task: Task,
  helpers: readonly Helper[],
): Promise<{ helpers: Helper[]; start: Handout[]; how: string }> {
  const known = new Set((await helperLines(ctx, task)).map(({ id }) => id))
  const fresh = helpers.filter(({ id }) => id === undefined || !known.has(id))
  if (fresh.length === 0) return { helpers: [], start: [], how: "" }
  const staffed = await staff(ctx, [...fresh])
  const here = staffed.on.length === 0
  const handed = here ? fresh.map(answeredHere) : staffed.on
  const filed = await withBriefFiles(ctx, task, handed)
  return {
    helpers: handed,
    start: filed.map((helper) => ({
      id: helper.id ?? "",
      name: nameOf(helper),
      brief_file: helper.brief_file,
      ...(helper.model !== undefined ? { model: helper.model } : {}),
      ...(helper.effort !== undefined ? { effort: helper.effort } : {}),
      ...(helper.minutes !== undefined ? { minutes: helper.minutes } : {}),
    })),
    how: here
      ? "Helpers are set to this session: read each brief and follow it yourself."
      : staffed.start,
  }
}

/** The record says so when nobody fresh read the change. */
const answeredHere = (helper: Helper): Helper => ({
  ...helper,
  brief: helper.brief.replace(/ <<'QL_ANSWER'/, ` --judge "${BUILT_HERE}" <<'QL_ANSWER'`),
})
