// The ungated utility commands: doctor, card, show, guide. `find` and `tasks` are in tasks.ts.

import { isDevBuild, PHASES, phaseText } from "#workflow"
import { AGENT_NAMES } from "../../core/agents/ids.ts"
import { launcherProblemText, readLauncherProblem } from "../../core/install/launcher-problem.ts"
import { type QuestionPicker, questionPickers } from "../../core/install/question-pickers.ts"
import { renderSkill } from "../../core/install/skills.ts"
import { showTopic } from "../../core/next.ts"
import { resolveRepo } from "../../core/paths.ts"
import { checkoutLeaseStatus } from "../../core/run/lease.ts"
import { isArchived } from "../../core/task/archive.ts"
import { doctor, inspectInstalledMod } from "../../core/task/reconcile.ts"
import { isTerminal, listTasks } from "../../core/task/store.ts"
import { taskCard } from "../../core/task-card.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { doctorLines } from "../plain-lines.ts"
import { requireTask } from "./shared.ts"

/** One line per installed agent: `Codex: question picker off (default_mode_request_user_input = false in …)`. */
function questionPickerLine({ agent, state, reason }: QuestionPicker): string {
  const text =
    state === "ready"
      ? "question picker ready"
      : state === "off"
        ? `question picker off (${reason})`
        : "questions are numbered choices"
  return `${AGENT_NAMES[agent]}: ${text}`
}

export async function doctorCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const mod = await inspectInstalledMod(ctx)
  if (mod !== null)
    return err({
      code: "state_mismatch",
      message: mod,
      stored: "installed mod",
      found: "hooks/register.tsx differs from the shipped hook",
      fix: "qualitylayer install --refresh",
    })
  const repair = args.includes("--repair") || args.includes("--yes")
  const repo = await resolveRepo(ctx)
  if (!repo.ok) return repo
  const open = (await listTasks(ctx, repo.data)).filter((t) => !isTerminal(t.stage))
  const reports = []
  for (const task of open) reports.push(await doctor(ctx, task, repair))
  const { holders, issues: leases } = await checkoutLeaseStatus(ctx, repo.data.root, repair)
  // A hook that could not reach the App stayed silent; this is where the person learns of it.
  const launcher = await readLauncherProblem(ctx)
  const pickers = await questionPickers(ctx)
  const consistent = reports.every((r) => r.consistent) && leases.length === 0
  const problem = launcher === null ? null : launcherProblemText(launcher)
  const data = {
    consistent,
    reports,
    leases,
    checkout_holders: holders,
    launcher,
    question_pickers: pickers,
    message: [
      reports.length === 0
        ? "no open task in this repository"
        : reports.map((r) => r.message).join("\n"),
      ...holders.map((holder) => holder.message),
      ...pickers.map(questionPickerLine),
      ...(problem !== null ? [problem] : []),
    ].join("\n"),
  }
  const archived = (await Promise.all(open.map((task) => isArchived(ctx, task)))).filter(Boolean)
  const terminalText = doctorLines({
    ...{ consistent, reports, holders, launcher: problem, pickers },
    open: open.length - archived.length,
  })
  return { ok: true, data, terminalText }
}

/** `card T<n>`: one task card and the contract sections it names, read-only. */
export async function cardCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const id = args[0]
  if (id === undefined || !/^T\d+$/i.test(id)) {
    return err({ code: "bad_args", message: "usage: qualitylayer card T<n>" })
  }
  const task = await requireTask(ctx)
  if (!task.ok) return task
  const card = await taskCard(ctx, task.data, id)
  if (!card.ok) return card
  const { card: text, contract, unresolved, pages } = card.data
  return ok({
    task: card.data.id,
    card: text,
    contract,
    ...(unresolved.length > 0 ? { unresolved } : {}),
    ...(pages.length > 0 ? { artifact_pages: pages } : {}),
  })
}

/**
 * `guide`: the skill's rules as plain text, for a session the user started
 * with a goal that names QualityLayer. The user's own prompt is the opt-in, so
 * the agent needs no skill it may not load itself.
 */
export function guideText(): string {
  const script = process.argv[1] ?? ""
  const binary = script.endsWith(".ts") ? `bun run ${script}` : process.execPath
  const body = renderSkill(binary).replace(/^---\n[\s\S]*?\n---\n/, "")
  return (
    "QualityLayer's rules for this session, the same the ql-workflow skill carries. The user asked " +
    "for this work in their own prompt; follow these rules for it.\n" +
    body
  )
}

/**
 * `show <topic>`: a text on demand. A development build prints a phase by its name; any other topic
 * is the "show me" view, a page drawn for the person about it, at any stage, without moving the task.
 */
export async function showCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const topic = args.join(" ").trim()
  if (topic === "")
    return err({
      code: "bad_args",
      message: `usage: qualitylayer show <topic>${isDevBuild ? ` | show <${PHASES.join(" | ")}>` : ""}`,
    })
  const text = isDevBuild && args.length === 1 ? phaseText(topic) : undefined
  if (text !== undefined) return ok({ phase: topic, instructions: text })
  return showTopic(ctx, topic)
}
