// What a reviewer `done` hands out is told: the job, what was agreed, the change, the proof there is
// and how it hands in its answer. On a second look: what failed, what changed since, and nothing else.

import type { Ctx } from "../../ctx.ts"
import { briefText, type Helper } from "../briefs.ts"
import { briefInvocation } from "../briefs-command.ts"
import { scanBrief } from "../code-quality/scanners/scan.ts"
import { readTaskScans } from "../code-quality/scanners/task-scans.ts"
import { parseDoc } from "../docs/frontmatter.ts"
import { reviewFocus } from "../factory-runtime/verify-stage.ts"
import { buildBase } from "../git/base.ts"
import { commitsSection } from "../git/commits-since.ts"
import { leftOutWords } from "../git/left-out.ts"
import { otherWork, taskDiffCommand, taskFiles } from "../git/task-change.ts"
import { ticketSection } from "../integrations/ticket-file.ts"
import { quotedBlock } from "../quoted.ts"
import { shellQuote } from "../shell.ts"
import { type Task, taskDocPath } from "../task/store.ts"
import { type PointProof, pointStates } from "./points.ts"
import type { Review } from "./reviews.ts"

/** `files`: the whole change. `moved`: on a second look, what of it this reader is given. */
export type OwnBrief = { review: Review; name: string; files: string[]; moved?: string[] }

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
  {
    points,
    rated,
    says = "<what triggers it, what goes wrong, how to see it>",
  }: { points: boolean; rated: boolean; says?: string },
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
      `bug ${rated ? "<critical|high|medium|low> " : ""}<file>:<line> ${says}`,
      "note <anything else worth a line>",
      "QL_ANSWER",
      "```",
    ].join("\n"),
    `One line for each${points ? " point and each" : ""} bug; without one, write \`bugs: none\`. ${rated ? "" : "Open one that touches people's data or access with `bug security`: a pull request others may read then only counts it. "}${points ? "A point you could not check gets `not checked` and why. " : ""}Where your shell has no \`<<\`, put the text in a file outside the repository and add \`--file <path>\`.`,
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
  // The words alone: the file's head is QualityLayer's own record.
  const text = parseDoc(await ctx.fs.readFile(path).catch(() => "")).body.trim()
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

/** What lies in the checkout and does not go out with the change: the reviewer runs with it, others do not. */
async function besideSection(ctx: Ctx, task: Task): Promise<string> {
  const out = leftOutWords((await taskFiles(ctx, task)).out)
  const commits = await commitsSection(ctx, task)
  const others = commits === "" ? "" : `\n\n${commits}`
  return out === ""
    ? others
    : `${others}\n\nBeside it in the checkout, and not in the change:\n\n${quotedBlock(out)}\n\nSay whether the change works without them: what needs one of them is a bug.`
}

async function changeSection(ctx: Ctx, task: Task, own: OwnBrief): Promise<string> {
  const { review, files: all, moved } = own
  const base = (await buildBase(ctx, task).catch(() => null)) ?? "HEAD"
  const beside = await besideSection(ctx, task)
  if (moved === undefined)
    return `## The change\n\nRepository \`${task.repoRoot}\`, \`${await taskDiffCommand(ctx, task, base)}\`.\n\n${listed(all)}${beside}`
  const rest = all.filter((path) => !moved.includes(path) && !path.startsWith("/"))
  const diff = await taskDiffCommand(ctx, task, base, [...(await otherWork(ctx, task)), ...rest])
  return `${[
    "## This is a second look",
    `The whole change was read before. Look at the files below, which changed since${review.points.length > 0 ? ", and at the points above" : ""}; everything else stands. A new bug counts when it is in those files.`,
    ...(review.again?.length
      ? [
          `Found then, and said to be fixed. Report one again only where it still stands:\n\n${quotedBlock(review.again.map((text) => `- ${text}`).join("\n"))}`,
        ]
      : []),
    `Repository \`${task.repoRoot}\`. Changed since, as they differ from before this task (\`${diff}\`):\n\n${listed(moved)}`,
  ].join("\n\n")}${beside}`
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
    await ticketSection(ctx, task),
    await changeSection(ctx, task, own),
    scans === null ? "" : scanBrief(scans),
    (await reviewFocus(ctx, task, security ? ["security"] : ["code", "independent"])) ?? "",
    `## Rules\n\n${REVIEW_RULES}`,
    await answerSection(ctx, task, review.id, {
      points: review.points.length > 0,
      rated: security,
      ...(security ? { says: "<what is missing, what follows for people, the fix>" } : {}),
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
