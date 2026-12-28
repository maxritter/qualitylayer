// The stages of one task for the Herdr Desktop side panel, in the App's own words: at a stop the facts
// line and the rows of proof, in a working stage the App's list of what agents do. Derived from
// TaskDetail with the App's own rules (stage tabs, stage view, stage list), so both say the same.

import { createHash } from "node:crypto"
import { NAMES } from "../core/docs/names.ts"
import { flowStepOf } from "../core/flow.ts"
import { PROOF_HEADING } from "../core/stop/proof-section.ts"
import type { ProofRow, StopFacts, StopView } from "../core/stop/types.ts"
import type { StageSurface } from "../factory-contracts.ts"
import type { TurnSnapshot } from "../interaction/contracts.ts"
import { type StageTab, stageTabs, type TabTone } from "../ui/model-tabs.ts"
import { buildView, type CardState, type StepStatus } from "../ui/steps/implement/view.ts"
import { doneWords, endWords, type StageItemState, spanWords } from "../ui/steps/progress/items.ts"
import { agentsOn } from "../ui/steps/progress/place.ts"
import { stageItemsOf } from "../ui/steps/progress/stage-items.ts"
import { type StageView, stageView } from "../ui/steps/stage-view.ts"
import type { TaskDetail } from "./api-types.ts"
import { plain, planGist } from "./herdr-view-model.ts"

export type HerdrStep = "plan" | "implement" | "verify" | "shipped"

/** Green done, blue agents at work, amber the person's move, red stopped or failed, a ring to come. */
export type HerdrMark = "done" | "working" | "you" | "stopped" | "next"

export type HerdrLine = { key: string; title: string; words: string; mark: HerdrMark }

/** The rows under a heading, each with the smaller rows it opens to. */
export type HerdrRows = {
  title: string
  count: string
  rows: (HerdrLine & { parts: HerdrLine[] })[]
}

export type HerdrStage = {
  id: string
  label: string
  surface: StageSurface | "review"
  mark: HerdrMark
  /** The task stands here. */
  current: boolean
  /** The App's address of this stage. */
  route: string
  kind: "stop" | "list"
  /** What the page says first. */
  lead: string[]
  facts: { words: string; mark: HerdrMark } | null
  rows: HerdrRows | null
  /** A page is drawn for this stop; without one the App shows the plain document. */
  drawn: boolean
}

const TAB_MARK: Record<TabTone, HerdrMark> = {
  done: "done",
  live: "working",
  you: "you",
  bad: "stopped",
  todo: "next",
}

const ITEM_MARK: Record<StageItemState, HerdrMark> = {
  waiting: "next",
  working: "working",
  done: "done",
  // Failed with agents on it: theirs, so it is no alarm.
  fixing: "working",
  failed: "stopped",
  "not-needed": "next",
  "not-run": "next",
}

const PROOF_MARK: Record<ProofRow["state"], HerdrMark> = {
  planned: "next",
  checking: "working",
  proven: "done",
  confirmed: "done",
  failed: "stopped",
  "not-run": "next",
  yours: "you",
}

/** The place in the three steps a workflow row draws; every stage before Implement reads as Plan. */
export const stepOfStage = (stage: string): HerdrStep =>
  stage === "implement" || stage === "verify" || stage === "shipped" ? stage : "plan"

function factsOf(facts: StopFacts | null): HerdrStage["facts"] {
  if (facts === null) return null
  const failed = (facts.points?.failed ?? 0) + (facts.checks?.failed ?? 0) > 0
  // The rest is worth knowing before an approval, and no failure.
  const open = facts.notRun.length > 0 || facts.red.length > 0 || facts.moved
  return { words: facts.words, mark: failed ? "stopped" : open ? "you" : "done" }
}

function proofRowsOf(proof: readonly ProofRow[]): HerdrRows | null {
  if (proof.length === 0) return null
  const planned = proof.every((row) => row.state === "planned")
  return {
    title: PROOF_HEADING[planned ? "planned" : "result"],
    count: "",
    rows: proof.map((row) => ({
      key: `point-${row.point}`,
      title: plain(row.title),
      words: planned ? row.label : row.words,
      mark: PROOF_MARK[row.state],
      parts: [],
    })),
  }
}

const STEP_MARK: Record<StepStatus, HerdrMark> = {
  done: "done",
  run: "working",
  progress: "next",
  wait: "next",
}
const CARD_MARK: Record<CardState, HerdrMark> = {
  done: "done",
  building: "working",
  stopped: "stopped",
  next: "next",
}

/** The steps of a build with the tasks they open to; null for one that keeps none. */
function buildRowsOf(detail: TaskDetail, view: StageView, now: number): HerdrRows | null {
  const { steps } = buildView(detail, agentsOn(detail, view, now).active, now)
  if (steps.length === 0) return null
  return {
    title: "Steps",
    count: `${steps.filter(({ status }) => status === "done").length} of ${steps.length}`,
    rows: steps.map(({ n, title, status, since, cards }) => ({
      key: `step-${n}`,
      title: plain(title),
      words:
        status === "run"
          ? ["working", since === undefined ? "" : spanWords(now - since)]
              .filter(Boolean)
              .join(" · ")
          : "",
      mark: STEP_MARK[status],
      parts: cards.map((card) => ({
        key: card.id,
        title: plain(card.title),
        words: "",
        mark: CARD_MARK[card.state],
      })),
    })),
  }
}

function listRowsOf(detail: TaskDetail, view: StageView, now: number): HerdrRows | null {
  const build = view.surface === "build" ? buildRowsOf(detail, view, now) : null
  if (build !== null) return build
  const { title, items } = stageItemsOf(detail, view, now)
  if (items.length === 0) return null
  return {
    title,
    count: doneWords(items),
    rows: items.map((item) => ({
      key: item.key,
      title: plain(item.title),
      words: endWords(item, now),
      mark: ITEM_MARK[item.state],
      parts: (item.detail?.parts ?? []).map((part) => ({
        key: part.key,
        title: plain(part.title),
        words: "",
        mark: ITEM_MARK[part.state],
      })),
    })),
  }
}

/** The stage's address: the task opens on the stage it stands at; an earlier one by its step. */
function routeOf(detail: TaskDetail, view: StageView, current: boolean): string {
  const step = { plan: "plan", build: "implement", verify: "verify" }[view.surface as string]
  return current || step === undefined ? `task/${detail.id}` : `step/${detail.id}/${step}`
}

/** What agents still work on reads as working whatever the tab says of a hand-over in between. */
function markOf(tab: StageTab, current: boolean, who: { needsYou: boolean; stopped: boolean }) {
  if (!current || tab.tone === "bad") return TAB_MARK[tab.tone]
  if (who.needsYou) return "you"
  return who.stopped ? "stopped" : TAB_MARK[tab.tone]
}

function isCurrent(detail: TaskDetail, tab: StageTab): boolean {
  if (tab.review) return true
  return tab.stageId === undefined
    ? tab.step === flowStepOf(detail.stage)
    : (tab.executing ?? false)
}

export type StageReading = {
  now: number
  needsYou: boolean
  turn?: TurnSnapshot | null
  /** The opening words of the drawn pages, by stop. */
  leads?: ReadonlyMap<string, string>
}

const planBody = (detail: TaskDetail): string =>
  detail.pages?.find((page) => page.step === "plan")?.body ?? ""

function leadOf(detail: TaskDetail, view: StageView, drawn: string | undefined): string[] {
  if (drawn) return [drawn]
  return view.surface === "plan" ? planGist(planBody(detail)) : []
}

function stageOf(detail: TaskDetail, tab: StageTab, at: StageReading): HerdrStage | null {
  const step = tab.step === "plan" ? NAMES.plan : tab.step
  const view = stageView(detail, tab.stageId ? `stage:${tab.stageId}` : step)
  if (view === null) return null
  const current = isCurrent(detail, tab)
  const stop: StopView | null = view.stop
  const kind = view.body === "list" ? "list" : "stop"
  const stopped = detail.handedBack !== undefined && detail.stage !== "shipped"
  return {
    id: view.key,
    label: tab.label,
    surface: view.surface,
    mark: markOf(tab, current, { needsYou: at.needsYou, stopped }),
    current,
    route: routeOf(detail, view, current),
    kind,
    lead: kind === "stop" ? leadOf(detail, view, at.leads?.get(view.key)) : [],
    facts: kind === "stop" ? factsOf(stop?.facts ?? null) : null,
    rows: kind === "stop" ? proofRowsOf(stop?.proof ?? []) : listRowsOf(detail, view, at.now),
    drawn: kind === "stop" && stop?.page != null,
  }
}

/** The task's stages in the App's order and words; none for a Chat. */
export function stagesOf(detail: TaskDetail, at: StageReading): HerdrStage[] {
  if (detail.type === "chat") return []
  const stages = stageTabs(detail, at.now, at.turn).flatMap((tab) => stageOf(detail, tab, at) ?? [])
  // A finished factory run stands nowhere: its last stage is the one to read.
  const last = stages.at(-1)
  if (last && !stages.some((stage) => stage.current)) last.current = true
  return stages
}

/** Short deterministic revision digest so the Herdr panel skips redundant redraws on unchanged polls. */
export function viewRevision(payload: unknown): string {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex").slice(0, 16)
}
