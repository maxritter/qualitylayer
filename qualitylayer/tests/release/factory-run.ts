// The release gate on a factory (`run-agent.ts --factory --pages`): which factory a run starts on, the
// person's decisions on the factory's own stages, and what the report says about the walk and about
// the pages the factory asked for.

import { cpSync, existsSync, readFileSync } from "node:fs"
import { basename, join, resolve } from "node:path"
import { marked } from "marked"
import { parse } from "yaml"
import { agentFileOf, folderDoc } from "../../src/core/docs/names.ts"
import { type DocFacts, schemaForDoc } from "../../src/core/docs/schema.ts"
import { type DocSection, splitSections } from "../../src/core/docs/sections.ts"
import { canonicalFactoryId, galleryNames } from "../../src/core/factory/discovery.ts"
import type { PageFormat } from "../../src/core/factory/page-formats.ts"
import { titleKey } from "../../src/core/factory/page-outline.ts"
import { PAGE_STEP, pageOf } from "../../src/core/factory/page-schema.ts"
import { readBuiltinBlueprintFiles } from "../../src/core/factory/standard.ts"
import { stageBlocked, stageGateHold } from "../../src/core/factory-runtime/stage-hold.ts"
import { schemaOfRun } from "../../src/core/factory-runtime/task-schema.ts"
import type { ResolvedFactoryRun } from "../../src/factory-contracts.ts"
import { FACTORIES_REPO_DIR, PAGES_REPO_DIR } from "../../src/factory-contracts.ts"
import {
  checksOf,
  codeOf,
  columnsOf,
  factsOf,
  filesOf,
  listOf,
  picturesOf,
  piecesOf,
} from "../../src/ui/step-page/page/formats.ts"

// ---------------------------------------------------------------------------- the start

/** The factory a run starts on: its id, the name a person says, and the folder to copy for an own one. */
export type FactoryChoice = { id: string; name: string; folder?: string }

const nameIn = (yaml: string, id: string): string => {
  const name = (parse(yaml) as { name?: unknown } | null)?.name
  return typeof name === "string" && name.trim() !== "" ? name.trim() : id
}

/** `--factory <built-in id | folder>`; anything else is an error before a run costs anything. */
export function factoryChoice(value: string): FactoryChoice {
  const folder = resolve(value)
  if (existsSync(join(folder, "factory.yaml"))) {
    const id = basename(folder)
    return { id, name: nameIn(readFileSync(join(folder, "factory.yaml"), "utf8"), id), folder }
  }
  const short = canonicalFactoryId(value).replace(/^ql\//, "")
  const builtin = galleryNames().find((name) => name === short)
  if (builtin === undefined)
    throw new Error(
      `--factory takes a folder with a factory.yaml or one of ${galleryNames().join(", ")}; "${value}" is neither`,
    )
  const yaml = readBuiltinBlueprintFiles(builtin).files["factory.yaml"]?.content ?? ""
  return { id: `ql/${builtin}`, name: nameIn(String(yaml), builtin) }
}

/** The factory's files and the shared pages, where a repository keeps them. */
export function placeFactory(repo: string, choice: FactoryChoice | null, pages?: string): void {
  if (choice?.folder !== undefined)
    cpSync(choice.folder, join(repo, FACTORIES_REPO_DIR, choice.id), { recursive: true })
  if (pages !== undefined) cpSync(resolve(pages), join(repo, PAGES_REPO_DIR), { recursive: true })
}

/** How a person asks for a task on a factory, in their own agent. */
export function factoryWords(choice: FactoryChoice | null): string {
  return choice === null ? "" : ` with the ${choice.name} factory`
}

// ---------------------------------------------------------------------------- the person's decisions

type Api = (path: string, init?: RequestInit) => Promise<Response>

export type StageDecision = {
  stage: string
  visit: number
  gate: string
  decision: "approved" | "sent back" | "declined" | "fix once more"
  at: string
  status: number
}

/** The person lets a stage that ran out of fix rounds go on this often; then the run is stuck. */
const MORE_ROUNDS = 1

/**
 * The person's side of a factory's own stages: they read what the stage recorded for `readMs`, then
 * approve it on its page. A publication is left alone (the run has no forge), and a stage out of fix
 * rounds may try once more. Plan and Verify keep the gate's own approvals. With `sendBack` they send
 * the first of these stages back once, with those words.
 */
export function stageGateResponder(api: Api, readMs: number, sendBack?: string) {
  let toSend = sendBack
  const opened = new Map<string, number>()
  const extended = new Map<string, number>()
  const post = async (task: string, route: string, body: object) =>
    api(`/api/tasks/${encodeURIComponent(task)}/${route}`, {
      method: "POST",
      body: JSON.stringify(body),
    })
  return async (
    task: string,
    run: ResolvedFactoryRun | null,
    now = Date.now(),
  ): Promise<StageDecision | null> => {
    const hold = stageGateHold(run)
    const blocked = hold === null ? stageBlocked(run) : null
    const held = hold ?? blocked
    if (run === null || held === null) return null
    const { attempt, stage } = held
    const gate = hold?.gate.gateId ?? "rounds"
    const key = `${attempt.attemptId}|${gate}`
    if (!opened.has(key)) opened.set(key, now)
    if (now - (opened.get(key) ?? now) < readMs) return null
    const base = { expectedRevision: run.revision, inputId: crypto.randomUUID() }
    let decision: StageDecision["decision"] = "approved"
    let reply: Response
    if (hold === null) {
      const more = (extended.get(stage.id) ?? 0) + 1
      if (more > MORE_ROUNDS)
        throw new Error(`${stage.displayName} used up its fix rounds again after one more round`)
      extended.set(stage.id, more)
      decision = "fix once more"
      reply = await post(task, "factory-recover", {
        ...base,
        attemptId: attempt.attemptId,
        action: "back",
      })
    } else if (hold.gate.kind === "publish") {
      decision = "declined"
      reply = await post(task, "factory-publish", {
        ...base,
        attemptId: attempt.attemptId,
        gateId: gate,
        approvedHeadDigest: attempt.candidate?.combinedDigest ?? hold.gate.revisionDigest,
        outcome: "declined",
      })
    } else {
      const remark = toSend
      toSend = undefined
      if (remark !== undefined) decision = "sent back"
      reply = await post(task, "factory-gate", {
        ...base,
        gateKey: {
          runId: run.runId,
          attemptId: attempt.attemptId,
          gateId: gate,
          revisionDigest: hold.gate.revisionDigest,
          candidateDigest: attempt.candidate?.combinedDigest ?? null,
        },
        decision: remark === undefined ? "approved" : "changes-requested",
        ...(remark === undefined ? {} : { remark }),
      })
    }
    // The agent moved the run meanwhile: the next look decides on what stands then.
    if (reply.status === 409) return null
    if (!reply.ok)
      throw new Error(`${stage.displayName}'s ${gate} decision returned HTTP ${reply.status}`)
    return {
      stage: stage.id,
      visit: attempt.visit,
      gate,
      decision,
      at: new Date(now).toISOString(),
      status: reply.status,
    }
  }
}

// ---------------------------------------------------------------------------- the walk

/** Every round of every stage in order, the ways back it took, and the person's decisions. */
export function factoryWalk(run: ResolvedFactoryRun) {
  const order = run.pinnedSpec.blueprint.stageOrder
  const loops: { from: string; to: string; because: string }[] = []
  const stages = run.attempts.map((attempt) => {
    const taken = attempt.transitionTaken
    const to = taken === undefined ? -1 : order.indexOf(taken.to)
    if (taken !== undefined && to !== -1 && to <= order.indexOf(attempt.stageId))
      loops.push({ from: attempt.stageId, to: taken.to, because: taken.fact ?? taken.reason })
    return {
      stage: attempt.stageId,
      label: attempt.stageLabel,
      visit: attempt.visit,
      status: attempt.status,
      minutes:
        attempt.endedAt === null
          ? null
          : Math.round((attempt.endedAt - attempt.startedAt) / 6000) / 10,
      ...(taken === undefined ? {} : { to: taken.to, because: taken.fact ?? taken.reason }),
      checks: (attempt.checkRecords ?? []).map(
        ({ point, stepId, outcome }) => `${point} ${stepId}: ${outcome}`,
      ),
    }
  })
  const approvals = run.attempts.flatMap((attempt) =>
    attempt.gates.map((gate) => ({
      stage: attempt.stageId,
      visit: attempt.visit,
      gate: gate.gateId,
      state: gate.state,
      ...(gate.decidedBy === undefined ? {} : { by: gate.decidedBy }),
      ...(gate.decidedAt === undefined ? {} : { at: new Date(gate.decidedAt).toISOString() }),
    })),
  )
  return { id: run.factoryId, name: run.factoryName, status: run.status, stages, loops, approvals }
}

// ---------------------------------------------------------------------------- the pages

const bodyOf = (section: DocSection): string =>
  section.markdown
    .replace(/^## .*\n?/, "")
    .replace(/<!--(?!\s*ql:artifact)[\s\S]*?-->/g, "")
    .trim()

const fences = (body: string, lang: RegExp) => (body.match(lang) ?? []).length

/** How many pieces of a section its format draws, by the App's own readers; the rest stays Markdown. */
const DRAWN: Record<PageFormat, (body: string) => number> = {
  text: () => 1,
  note: () => 1,
  warning: () => 1,
  tabs: (body) => piecesOf(body).items.length,
  bullets: (body) => listOf(body, false).items.length,
  steps: (body) => listOf(body, true).items.length,
  checklist: (body) => checksOf(body).items.length,
  columns: (body) => columnsOf(body).items.length,
  cards: (body) => piecesOf(body).items.length,
  options: (body) => piecesOf(body).items.length,
  timeline: (body) => factsOf(body).items.length,
  numbers: (body) => factsOf(body).items.length,
  facts: (body) => factsOf(body).items.length,
  table: (body) => marked.lexer(body).filter((token) => token.type === "table").length,
  diagram: (body) => fences(body, /^```mermaid/gm),
  pictures: (body) => picturesOf(body).items.length,
  artifact: (body) => fences(body, /<!--\s*ql:artifact /g),
  compare: (body) => (picturesOf(body).items.length === 2 ? 2 : 0),
  snippet: (body) => codeOf(body).items.length,
  diff: (body) => fences(body, /^```diff/gm),
  files: (body) => filesOf(body).items.length,
}

/** One of an outline's sections as the agent wrote it. */
type SectionReport = {
  title: string
  format: string
  state: "written" | "none" | "left out" | "missing"
  /** Whether the format draws it; absent where nothing was written or a part draws itself. */
  drawn?: boolean
  /** The names the author gave its columns or parts that the section does not carry. */
  missingNames?: string[]
}

export type PageReport = {
  file: string
  page: string
  words: number
  inOrder: boolean
  sections: SectionReport[]
  /** Headings of Standard's file the page does not ask for, written anyway. */
  standardOnly: string[]
  /** Other headings the agent added. */
  added: string[]
  leftOut: string[]
}

const wordsIn = (text: string) =>
  text
    .replace(/<!--[\s\S]*?-->/g, " ")
    .split(/\s+/)
    .filter(Boolean).length

/** What the agent made of each page the run's factory or repository asked for. */
export function pageReports(
  run: ResolvedFactoryRun,
  facts: DocFacts,
  read: (file: string) => string | null,
): PageReport[] {
  return (["plan", "build", "verify"] as const).flatMap((surface) => {
    const page = pageOf(run, surface)
    const step = PAGE_STEP[surface]
    const file = folderDoc(step)
    const text = read(file)
    if (page === null || text === null) return []
    const found = splitSections(text, []).sections
    const at = (title: string) =>
      found.findIndex((section) => titleKey(section.title) === titleKey(title))
    const own = splitSections(read(agentFileOf(step)) ?? "", []).sections
    const left = own.find((section) => titleKey(section.title) === titleKey("Left out"))
    const leftOut = left === undefined ? [] : bodyOf(left).split("\n").filter(Boolean)
    const sections = page.entries.map(({ title, part, section }): SectionReport => {
      const heading = part?.title ?? title
      const format = part === null ? (section?.block ?? section?.format ?? "text") : "part"
      const body = found[at(heading)] === undefined ? "" : bodyOf(found[at(heading)] as DocSection)
      if (body === "") {
        const optional = section?.onlyIf != null || part?.when !== undefined
        return { title: heading, format, state: optional ? "left out" : "missing" }
      }
      if (/^None\b/.test(body)) return { title: heading, format, state: "none" }
      if (part !== null || section === null || section.block !== null)
        return { title: heading, format, state: "written" }
      const missingNames = section.names.filter(
        (name) => !body.toLowerCase().includes(name.toLowerCase()),
      )
      return {
        title: heading,
        format,
        state: "written",
        drawn: DRAWN[section.format](body) > 0,
        ...(missingNames.length > 0 ? { missingNames } : {}),
      }
    })
    const places = sections.map(({ title }) => at(title)).filter((place) => place !== -1)
    const asked = new Set(
      (schemaOfRun(file, facts, run)?.sections ?? []).map((spec) => titleKey(spec.heading)),
    )
    const standard = new Set(
      (schemaForDoc(file, facts)?.sections ?? []).map((spec) => titleKey(spec.heading)),
    )
    const extra = found
      .map((section) => section.title)
      .filter((title) => !asked.has(titleKey(title)))
    return [
      {
        file,
        page: page.page.file,
        words: wordsIn(text.replace(/^---\n[\s\S]*?\n---\n/, "")),
        inOrder: places.every((place, index) => index === 0 || place > (places[index - 1] ?? -1)),
        sections,
        standardOnly: extra.filter((title) => standard.has(titleKey(title))),
        added: extra.filter((title) => !standard.has(titleKey(title))),
        leftOut,
      },
    ]
  })
}

/** What keeps a run on a factory from passing, in words: another factory, or one that did not finish. */
export function factoryProblems(choice: FactoryChoice, run: ResolvedFactoryRun | null): string[] {
  if (run === null) return ["the task holds no factory run"]
  return [
    ...(run.factoryId === choice.id
      ? []
      : [`the task started on ${run.factoryId} instead of ${choice.id}`]),
    ...(run.status === "completed" ? [] : [`the ${run.factoryName} run ended ${run.status}`]),
  ]
}

/** The approvals the gate itself must hold a receipt for: only those the factory's stages ask. */
export function askedApprovals(run: ResolvedFactoryRun | null, required: string[]): string[] {
  if (run === null) return required
  const gates = run.attempts.flatMap(({ surface, gates }) =>
    gates.filter(({ state }) => state !== "skipped").map(({ gateId }) => ({ surface, gateId })),
  )
  const stages = Object.values(run.pinnedSpec.blueprint.stages)
  return required.filter((target) =>
    target === "final"
      ? stages.some((stage) => Object.values(stage.gates).some((gate) => gate.final))
      : gates.some(({ surface }) => surface === "plan"),
  )
}
