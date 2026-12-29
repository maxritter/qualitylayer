// Every `automations/<name>/automation.md`, with the policy the factory itself sets as its default.
import type { AutomationPolicy, FactoryAutomationDef } from "../../../factory-contracts.ts"
import { parseDurationSeconds } from "../components/manifest.ts"
import {
  extensionOf,
  type Fields,
  given,
  listOf,
  numberOf,
  oneOf,
  recordOf,
  stringsOf,
  textOf,
} from "../document-values.ts"
import { isRecord, recordOrEmpty } from "../plain-record.ts"
import type { FrontmatterDocument } from "../yaml-cst.ts"

function escalationsOf(raw: unknown): AutomationPolicy["escalations"] {
  if (!isRecord(raw) || raw.mode !== "runs-inbox") return undefined
  return { mode: "runs-inbox", ...given({ on: stringsOf(raw.on) }) }
}

function automationPolicy(ext: Fields): AutomationPolicy & { repositories?: string[] } {
  return given({
    repositories: stringsOf(ext.repositories),
    delta: recordOf(ext.delta),
    dispatchMode: oneOf(ext.dispatchMode, ["task", "run-log"] as const),
    minPlanLeftPercent: numberOf(ext.minPlanLeftPercent),
    timeoutSeconds: numberOf(ext.timeoutSeconds),
    prPolicy: recordOf(ext.prPolicy) as AutomationPolicy["prPolicy"],
    escalations: escalationsOf(ext.escalations),
    commands: recordOf(ext.commands) as AutomationPolicy["commands"],
    read: stringsOf(ext.read),
  })
}

/** The policy of the factory's own block: what each automation starts from. */
export const factoryPolicy = (root: Fields): AutomationPolicy => ({
  dispatchMode: root.kind === "automation" ? "run-log" : "task",
  ...automationPolicy(root),
  ...automationPolicy(recordOrEmpty(root.triggers)),
})

type Trigger = FactoryAutomationDef["triggers"][number]

function scheduleOf(raw: unknown): Trigger["schedule"] {
  const schedule = recordOrEmpty(raw)
  const isTimed = typeof schedule.cron === "string" || typeof schedule.cronUtc === "string"
  if (!isTimed) return undefined
  return {
    ...given({ name: textOf(schedule.name) }),
    cronUtc: String(schedule.cron ?? schedule.cronUtc),
  }
}

const triggersOf = (raw: unknown): Trigger[] =>
  listOf(raw)
    .filter(isRecord)
    .map((trigger) => ({
      provider: String(trigger.provider ?? "schedule"),
      event: String(trigger.event ?? "tick"),
      ...given({ filter: recordOf(trigger.filter), schedule: scheduleOf(trigger.schedule) }),
    }))

function buildAutomation(
  id: string,
  frontmatter: Fields,
  defaults: AutomationPolicy,
): FactoryAutomationDef {
  const ext = extensionOf(frontmatter)
  const dedupe = recordOrEmpty(ext.dedupe)
  const maxLateness = textOf(ext.maxLateness)
  return {
    id,
    ...defaults,
    ...automationPolicy(ext),
    enabledInDefinition: frontmatter.enabled !== false,
    target:
      typeof frontmatter.stage === "string"
        ? { kind: "stage", stage: frontmatter.stage }
        : { kind: "worker", worker: String(frontmatter.worker ?? "lead") },
    triggers: triggersOf(frontmatter.triggers),
    missed: ext.missed === "skip" ? "skip" : "coalesce",
    ...given({
      maxLatenessSeconds: maxLateness === undefined ? undefined : parseDurationSeconds(maxLateness),
    }),
    overlap: ext.overlap === "queue-one" ? "queue-one" : "skip",
    ...given({
      pullRequests: oneOf(ext.pullRequests, ["authored-by-me", "all-open"] as const),
      dedupeAgainst: Array.isArray(dedupe.against)
        ? (dedupe.against as FactoryAutomationDef["dedupeAgainst"])
        : undefined,
    }),
    automationFile: `automations/${id}/automation.md`,
  }
}

export const buildAutomations = (
  defaults: AutomationPolicy,
  documents: Record<string, FrontmatterDocument>,
): Record<string, FactoryAutomationDef> =>
  Object.fromEntries(
    Object.entries(documents).map(([id, { frontmatter }]) => [
      id,
      buildAutomation(id, frontmatter ?? {}, defaults),
    ]),
  )
