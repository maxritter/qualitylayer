// What is not settled right now: open needs, unbuilt cards, failing verdicts, quality left, red checks
// and open questions. Verify's exit asks about them; the final approval waits while any stands.
import { createHash } from "node:crypto"
import type { Ctx } from "../ctx.ts"
import { failureWords } from "./check-failures.ts"
import { latestRuns, readCheckRecords } from "./checks.ts"
import { lastIteration, readBuildRecord } from "./docs/build-log.ts"
import { allTasks, dependenciesOf } from "./docs/outline.ts"
import { openFactoryItems } from "./factory-runtime/verify-stage.ts"
import { buildRevision } from "./gate/revision.ts"
import { openNeeds, readNeeds } from "./need/need.ts"
import { blockingQualityLeft, passRoles } from "./polish.ts"
import { quotedBlock } from "./quoted.ts"
import { newFailures, projectRedState } from "./red-checks.ts"
import { openQuestion } from "./task/question.ts"
import { readBatch } from "./task/question-batch.ts"
import type { Task } from "./task/store.ts"
import { taskFlow } from "./task-flow.ts"

export type OpenItem = {
  id: string
  source: "need" | "task" | "judge" | "quality" | "check" | "question"
  text: string
  /** The part of `text` a command, the repository or another agent wrote, and what names it. */
  said?: { lead: string; words: string }
  /** For a check: the scope it ran in (`all` for the project checks). */
  scope?: string
}
const hash = (value: string) => createHash("sha256").update(value).digest("hex")
/** `<lead> <words>` for people and records; an agent gets the words as quoted data. */
const saidItem = (item: Omit<OpenItem, "text">, lead: string, words: string): OpenItem => ({
  ...item,
  text: `${lead} ${words}`,
  said: { lead, words },
})

/** The item in an agent's reply. */
export const agentItem = ({ id, source, text, said }: OpenItem) => ({
  id,
  source,
  text: said ? `${said.lead}\n${quotedBlock(said.words)}` : text,
})

/** `S1 high: <the reviewer's words>`; the pass's other lines are QualityLayer's own. */
function qualityItem(text: string): OpenItem {
  const item = { id: itemId(text), source: "quality" as const }
  const finding = /^(\S+ (?:critical|high|medium|low):) ([\s\S]+)$/i.exec(text)
  return finding ? saidItem(item, finding[1] ?? "", finding[2] ?? "") : { ...item, text }
}

const itemId = (text: string) => `verify:open:${hash(JSON.stringify(text)).slice(0, 8)}`

/** Only explicit unmet needs and slices dependent on them can explain unfinished build cards. */
export async function humanNeedBlockedTasks(ctx: Ctx, task: Task): Promise<string[]> {
  const outline = (await taskFlow(ctx, task)).plan
  if (outline === null) return []
  const needed = new Set(
    (await readNeeds(ctx, task)).filter((need) => need.state === "open").map((need) => need.for),
  )
  const blocked = new Set(
    outline.slices
      .filter((slice) => slice.tasks.some((card) => !card.checked && needed.has(card.id)))
      .map((slice) => slice.n),
  )
  const dependent = new Set<number>()
  for (let changed = true; changed; ) {
    changed = false
    for (const slice of outline.slices) {
      if (!blocked.has(slice.n) && dependenciesOf(outline, slice).some((n) => blocked.has(n))) {
        blocked.add(slice.n)
        dependent.add(slice.n)
        changed = true
      }
    }
  }
  return outline.slices.flatMap((slice) =>
    slice.tasks
      .filter((card) => !card.checked && (needed.has(card.id) || dependent.has(slice.n)))
      .map((card) => card.id),
  )
}

/** What is not settled right now: failing verdicts, unbuilt cards, red checks, open needs and questions. */
export async function openItemsOf(ctx: Ctx, task: Task): Promise<OpenItem[]> {
  const revision = await buildRevision(ctx, task)
  const flow = await taskFlow(ctx, task)
  const iteration = lastIteration(await readBuildRecord(ctx, task))
  const needs = openNeeds(await readNeeds(ctx, task))
  const singleton = await openQuestion(ctx, task)
  const batch = await readBatch(ctx, task)
  const questions = [
    ...new Map(
      [...(singleton === null ? [] : [singleton]), ...(batch?.questions ?? [])]
        .filter((question) => question.gate !== "final")
        .map((question) => [question.id, question]),
    ).values(),
  ]
  const quality = await blockingQualityLeft(ctx, task, passRoles(flow.flow))
  const records = await readCheckRecords(ctx, task)
  // A red check stays open whatever the reviewer ruled, until it is fixed, shown to be red on the
  // task's base too (`check all --base`, test by test), or kept red by the person. The project
  // checks are the final gate's own result, so the two never disagree; a check that QualityLayer
  // did not run and the slice and task checks keep their own rule.
  const { red, excused } = await projectRedState(ctx, task, records)
  const open = new Set(red)
  const checks = latestRuns(records.filter((check) => check.scope !== "base")).filter((check) =>
    check.scope === "all"
      ? open.has(check) || (!check.ran && excused.standing.get(check)?.state !== "kept")
      : !check.ran || check.exit !== 0 || check.notRun !== undefined,
  )
  const items: OpenItem[] = []
  for (const need of needs)
    items.push({
      id: `need:${need.for}`,
      source: "need",
      text: `${need.for}: ${need.what}. ${need.why}`.trim(),
    })
  for (const card of flow.plan === null ? [] : allTasks(flow.plan).filter((card) => !card.checked))
    items.push({
      id: card.id,
      source: "task",
      text: `${card.id} is not ticked in the task cards: ${card.title}`,
    })
  for (const verdict of iteration?.verdicts.filter(
    (verdict) => verdict.verdict === "FAIL" || verdict.verdict === "MISSING",
  ) ?? [])
    items.push(
      saidItem(
        { id: itemId(`${verdict.kind} ${verdict.subject} ${verdict.text}`), source: "judge" },
        `[${verdict.verdict}] ${verdict.kind} ${verdict.subject}:`,
        verdict.text,
      ),
    )
  items.push(...quality.map(qualityItem))
  // A red project check the gate counts as recorded stays listed although its inputs moved since.
  for (const check of checks.filter((check) => check.revision === revision || open.has(check))) {
    const fresh = newFailures(excused, check)
    items.push({
      id: `check:${check.key ?? hash(`${check.scope}:${check.command}`).slice(0, 12)}`,
      source: "check",
      scope: check.scope,
      text: `${check.scope}: ${check.command}: ${check.notRun ?? `exit ${check.exit}`}${
        fresh.length > 0 ? ` · ${failureWords(fresh)}` : ""
      }`,
    })
  }
  items.push(...(await openFactoryItems(ctx, task, flow.flow.security)))
  for (const question of questions)
    items.push({ id: question.id, source: "question", text: question.question })
  return items
}
