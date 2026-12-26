// Pure display & formatting helpers for Factory Studio (zero React/DOM side effects): the names and
// states it shows. The helpers for one subject each live beside this file and are read from here too.
import {
  type FactoryDiscoveryEntry,
  type FactoryEdgeDef,
  type FactoryGitVisibility,
  type FactoryRunRow,
  type FactorySpec,
  type FactoryStageDef,
  type MemoryStagePolicy,
  STANDARD_FACTORY_ID,
} from "../../factory-contracts.ts"
import { plural } from "./factory-format.ts"
import { blockName } from "./factory-words.ts"

export {
  automationStatusText,
  automationTone,
  humanCronSchedule,
  humanMissedPolicy,
  humanOverlapResolution,
} from "./automation-words.ts"
export {
  formatDateTimeLocal,
  formatDuration,
  formatRelativeTime,
  plural,
} from "./factory-format.ts"
export {
  computeLineDiff,
  findStageAtLine,
  findStageLineRange,
  stageIdForFile,
} from "./factory-source.ts"
export { updateParameterDefaultInYaml, updateStageMemoryInYaml } from "./factory-yaml-edit.ts"
export {
  computeTelemetryStrip,
  type FactoryTelemetryStrip,
  runTotalDurationMs,
  stageTelemetrySummary,
  usualStage,
} from "./run-telemetry.ts"
export { addStagePageInYaml } from "./stage-page-yaml.ts"

const AGENT_DISPLAY_NAMES: Record<string, string> = {
  "claude-code": "Claude Code",
  codex: "Codex",
  pi: "Pi",
  "oh-my-pi": "Oh My Pi",
  opencode: "OpenCode",
  cursor: "Cursor",
  grok: "Grok",
  antigravity: "Antigravity",
  copilot: "GitHub Copilot",
}

/** Standard leads; every other built-in blueprint follows by name. */
export function sortBuiltins<Entry extends Pick<FactoryDiscoveryEntry, "id" | "name">>(
  entries: readonly Entry[],
): Entry[] {
  const rank = (entry: Entry) => Number(entry.id !== STANDARD_FACTORY_ID)
  return [...entries].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
}

/** A factory's name where a person picks one from a list: a preview says so. */
export const factoryLabel = (entry: { name: string; preview?: string }): string =>
  entry.preview ? `${entry.name} · Preview` : entry.name

export function humanAgentName(agent: string | null | undefined): string {
  if (!agent) return "No agent"
  return AGENT_DISPLAY_NAMES[agent] ?? agent
}

const RUN_STATUS_WORDS: Readonly<Record<FactoryRunRow["status"], string>> = {
  "waiting-human": "Needs you",
  "blocked-recovery": "Blocked",
  completed: "Done",
  cancelled: "Cancelled",
  paused: "Paused",
  failed: "Failed",
  starting: "Starting",
  running: "Running",
}

export function humanRunStatus(status: FactoryRunRow["status"]): string {
  return RUN_STATUS_WORDS[status]
}

export function humanGateLabel(gateId: string, isFinal: boolean): string {
  if (gateId === "final" || isFinal) return "Final approval"
  if (gateId === "publish") return "Create PR"
  if (gateId === "plan") return "Plan approval"
  return "Your approval"
}

const GIT_STATE_LABELS: Readonly<Record<FactoryGitVisibility["overall"], string>> = {
  ignored: "Ignored by Git",
  uncommitted: "Not committed",
  committed: "Committed",
  pushed: "Shared via Git",
  "not-a-repo": "Local folder",
  unknown: "Git status unknown",
}

export function gitStateLabel(state: FactoryGitVisibility["overall"]): string {
  return GIT_STATE_LABELS[state]
}

export type RunTone = "you" | "work" | "check" | "done" | "stop" | "todo" | "past"

const RUN_TONES: Readonly<Record<FactoryRunRow["status"], RunTone>> = {
  "waiting-human": "you",
  "blocked-recovery": "stop",
  failed: "stop",
  completed: "done",
  cancelled: "past",
  paused: "past",
  starting: "work",
  running: "work",
}

export function runStatusTone(run: FactoryRunRow): RunTone {
  const tone = RUN_TONES[run.status]
  if (tone !== "work") return tone
  const active = run.attempts.find((a) => a.attemptId === run.executingAttemptId)
  return active?.surface === "checks" || active?.surface === "reviews" ? "check" : tone
}

type MemorySummary = { mode: "auto" | "read-only" | "off" | "custom"; summary: string }

const MEMORY_SUMMARIES: Readonly<Record<"auto" | "read-only" | "off", MemorySummary>> = {
  auto: { mode: "auto", summary: "Reads the project's lessons and saves what it decided." },
  "read-only": { mode: "read-only", summary: "Reads the project's lessons and changes none." },
  off: { mode: "off", summary: "Reads and saves no lessons." },
}

type CustomMemory = Exclude<MemoryStagePolicy, string>

function memoryReads({ read }: CustomMemory): string {
  if (read === false) return "no reads"
  return read === true ? "reads project + personal" : `reads ${read.join(" + ") || "none"}`
}

export function describeMemoryPolicy(policy: MemoryStagePolicy): MemorySummary {
  if (typeof policy === "string") return MEMORY_SUMMARIES[policy]
  const writes = [
    policy.capture ? "captures" : null,
    policy.maintain ? "maintains freshness" : null,
  ].filter(Boolean)
  return {
    mode: "custom",
    summary: `${[memoryReads(policy), writes.join(", ") || "read-only"].join(", ")}.`,
  }
}

const FORGE_NAMES: Readonly<Record<string, string>> = { github: "GitHub", bitbucket: "Bitbucket" }

export function stageActiveTriggers(spec: FactorySpec): string[] {
  const triggers = Object.values(spec.automations)
    .flatMap((automation) => automation.triggers)
    .map((trigger) =>
      trigger.schedule?.cronUtc ? `cron ${trigger.schedule.cronUtc}` : trigger.provider,
    )
  const labels = new Set<string>(["App", "CLI", ...triggers])
  if (spec.jira && spec.jira.read !== "off") labels.add("Jira")
  const forge = FORGE_NAMES[spec.pr?.forge ?? ""]
  if (forge) labels.add(forge)
  return [...labels]
}

const EDGE_WORDS: Readonly<Record<NonNullable<FactoryEdgeDef["fact"]>, string>> = {
  "gate.approved": "you approve",
  "gate.changes-requested": "changes asked",
  "gate.skipped": "skipped",
  "suite.passed": "checks pass",
  "suite.failed": "a check failed",
  "suite.incomplete": "a check not run",
  "reviews.clear": "reviews pass",
  "reviews.blocking": "findings to fix",
  "publish.done": "published",
  "publish.declined": "not published",
  always: "next",
}

export function edgePillLabel(edge: FactoryEdgeDef): string {
  const fact = edge.fact ? EDGE_WORDS[edge.fact] : undefined
  return fact ?? edge.when ?? ""
}

export function stageBlockSummary(stage: FactoryStageDef): string {
  const counted = [
    [stage.planSections, "Plan section"],
    [stage.buildBlocks, "build block"],
    [stage.verifyBlocks, "verify block"],
  ] as const
  return [
    ...(stage.component ? [blockName(stage.component)] : []),
    ...counted.flatMap(([blocks, word]) => (blocks?.length ? [plural(blocks.length, word)] : [])),
  ].join(" · ")
}
