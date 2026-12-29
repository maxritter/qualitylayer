// What a round's agent is told. It is new at every stage and every try, so all it knows is in here, and
// everything other people or commands wrote reaches it as quoted data.

import type {
  FactoryStageDef,
  ResolvedFactoryRun,
  StageAttemptRecord,
} from "../../factory-contracts.ts"
import { quotedBlock } from "../quoted.ts"
import { foundBlock, recordLines } from "./found-block.ts"
import { stageText } from "./stage-text.ts"

/** The most of an earlier report an agent reads. */
export const REPORT_MAX = 4000

export type RoundBrief = {
  run: ResolvedFactoryRun
  stage: FactoryStageDef
  /** The commands that act outside its folder (round-mailbox.ts). */
  help: string
  /** What the stage's `work` command printed. */
  open: string
  /** What the trigger saw change, already marked as data. */
  changes: string
  /** This stage's report from the round before. */
  last: string
  /** Why the try before did not finish the stage, and what its agent reported. */
  refused: { why: string; report: string } | null
  /** How this agent approves (round-approval.ts); empty where the round may not. */
  approve: string
}

/** A stage's report: the agent's words, then what QualityLayer did for it, and what it did not. */
export function keptReport(
  said: string,
  done: readonly string[],
  refused: readonly string[],
): string {
  const lines = (title: string, each: readonly string[]) =>
    each.length > 0 ? [`${title}\n${each.map((line) => `- ${line}`).join("\n")}`] : []
  return [
    said,
    ...lines("What left this computer:", done),
    ...lines("What QualityLayer refused:", refused),
  ].join("\n\n")
}

/** The factory's words for the stage. Nobody decides in a round, so no gate asks for a page. */
function ownText(run: ResolvedFactoryRun, stage: FactoryStageDef): string {
  const { pinnedSpec } = run
  const stages = { [stage.id]: { ...stage, gates: {}, gateOrder: [] } }
  const blueprint = { ...pinnedSpec.blueprint, stages }
  // No attempts: the worker's text is told at every stage, for its agent has never read it.
  return stageText({ ...run, attempts: [], pinnedSpec: { ...pinnedSpec, blueprint } }, stage.id)
}

const section = (title: string, ...parts: readonly string[]): string => {
  const text = parts.filter((part) => part.trim() !== "")
  return text.length > 0 ? [`## ${title}`, ...text].join("\n\n") : ""
}

const resultOf = ({ stageLabel, output = "", checkRecords = [] }: StageAttemptRecord): string =>
  [`${stageLabel}:`, output.slice(0, REPORT_MAX), recordLines(checkRecords)]
    .filter(Boolean)
    .join("\n")

/** What the stages before produced, where the factory says that this one works from it. */
function before(run: ResolvedFactoryRun, stage: FactoryStageDef): string {
  if (!stage.inputs) return ""
  const done = run.attempts.filter(({ attemptId }) => attemptId !== run.executingAttemptId)
  return section(
    "What came before",
    `This stage works from: ${stage.inputs.trim()}`,
    quotedBlock(done.map(resultOf).join("\n\n")),
  )
}

/** The checks that sent the run back to this stage. */
function sentBack(run: ResolvedFactoryRun): string {
  const from = run.attempts.at(-2)
  if (from?.transitionTaken?.to !== run.executingStageId) return ""
  const red = (from.checkRecords ?? []).filter(({ outcome }) => outcome === "failed")
  return red.length > 0 ? section(`Why ${from.stageLabel} sent it back`, foundBlock(red)) : ""
}

function checksLine(run: ResolvedFactoryRun, stage: FactoryStageDef): string {
  const steps = run.pinnedSpec.suites[stage.suite ?? ""]?.steps ?? []
  if (steps.length === 0) return ""
  const names = steps.map(({ id, label }) => label ?? id).join(", ")
  return `QualityLayer decides whether the stage is done with its own checks, once you have ended: ${names}.`
}

export function roundPrompt(brief: RoundBrief): string {
  const { run, stage, refused } = brief
  return [
    [
      `You work alone in the background on ${stage.displayName}, a stage of ${run.factoryName}. Nobody reads questions: decide yourself, and say in your report what you decided.`,
      `You can write in the current folder only. A copy of the repository as committed, with its history, is in ./repository. You have no network and no sign-ins; whatever has to act outside your folder goes through the commands below, and each says what came of it.`,
      checksLine(run, stage),
    ]
      .filter(Boolean)
      .join("\n"),
    section("Commands", brief.help),
    ownText(run, stage),
    stage.outputs ? section("What the stage leaves", stage.outputs.trim()) : "",
    before(run, stage),
    section("Open now", quotedBlock(brief.open)),
    section("What changed", brief.changes),
    section("Your report from the last round", quotedBlock(brief.last)),
    sentBack(run),
    refused
      ? section(
          "The try before you",
          `Another agent worked on this stage just now, and it is not done. ${refused.why}`,
          quotedBlock(refused.report),
        )
      : "",
    section(
      "Your report",
      "Your last message is the report the person reads, and the only thing the next round remembers: a line for each thing you did, and for each thing you left with the reason. Nothing else in it.",
      brief.approve,
    ),
  ]
    .filter(Boolean)
    .join("\n\n")
}
