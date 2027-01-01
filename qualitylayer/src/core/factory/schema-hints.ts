// What to do about a schema violation: the fix a person or an agent can make, by keyword and place.
import type { ErrorObject } from "ajv/dist/2020.js"

/** Schemas of components and their files; every other name belongs to a factory. */
const COMPONENT_SCHEMAS: ReadonlySet<string> = new Set([
  "component",
  "render",
  "check-result",
  "bridge",
  "imports-lock",
  "local-state",
])

function schemaHintCommand(ref: string): string {
  const clean = ref.split("#")[0]?.replace(/\.schema\.json$/, "") ?? "x-qualitylayer"
  return `qualitylayer ${COMPONENT_SCHEMAS.has(clean) ? "component" : "factory"} schema ${clean}`
}

type Violation = {
  path: string
  params: Readonly<Record<string, unknown>>
  /** The command that prints the violated schema. */
  command: string
}

const UNKNOWN_PROPERTY_HINTS: ReadonlyMap<string, string> = new Map([
  ...["autoPublish", "autoMerge", "autoCommit"].map((name): [string, string] => [
    name,
    `QualityLayer forbids "${name}". Use an explicit publish gate with confirm: always (or pr.merge: own-on-request) instead.`,
  ]),
  [
    "enabledLocally",
    `Remove "enabledLocally" from tracked automation.md; enable automations per machine in Settings or factories.local.json.`,
  ],
  [
    "skipWhen",
    `Final approval and publish gates cannot be skipped; remove "skipWhen" from this gate.`,
  ],
])

function unknownPropertyHint({ path, params, command }: Violation): string {
  const property = String(params.additionalProperty ?? params.unevaluatedProperty ?? "")
  return (
    UNKNOWN_PROPERTY_HINTS.get(property) ??
    `Correct or remove "${property}" at ${path} (inspect allowed keys with \`${command}\`).`
  )
}

function missingPropertyHint({ path, params }: Violation): string {
  const missing = String(params.missingProperty ?? "")
  switch (missing) {
    case "to":
      return `Add required "to" at ${path} (e.g. \`to: <next-stage>\`, \`to: end\`, or \`to: [{ stage: ..., when: ... }]\`).`
    case "prompt":
      return `Add \`prompt: { file: stages/${path.split("/").at(-1)}.md }\` to this stage and write what it does there.`
    case "schemaVersion":
      return `Add \`schemaVersion: "0.2.0"\` at the top of factory.yaml.`
    case "suite":
      return `Add \`suite: <suite-id>\` matching an entry under x-qualitylayer.checks.suites.`
    default:
      return `Add required property "${missing}" at ${path}.`
  }
}

/** The words for the first of these path ends that matches. */
const byPathEnd = (path: string, words: readonly (readonly [end: string, words: string])[]) =>
  words.find(([end]) => path.endsWith(end))?.[1]

function allowedValuesHint(violation: Violation): string {
  const { path, params } = violation
  if (!Array.isArray(params.allowedValues)) return shapeHint(violation)
  const values = params.allowedValues.map((value) => JSON.stringify(value)).join(", ")
  const field = byPathEnd(path, [
    ["/permission/max", `Permission ceiling cannot be "bypass"; set permission.max`],
    ["/workerRole", "Set workerRole"],
    ["/merge", "Automatic merge is forbidden; set pr.merge"],
    ["/surface", "Set x-qualitylayer.surface"],
  ])
  return `${field ?? `Set ${path}`} to one of: ${values}.`
}

function constantHint({ path, params }: Violation): string {
  const allowed = JSON.stringify(params.allowedValue)
  return (
    byPathEnd(path, [
      ["/confirm", `PR creation always requires human confirmation; set confirm: ${allowed}.`],
      [
        "/requireClean",
        `Worktree cleanup must require a clean tree; set requireClean: ${allowed}.`,
      ],
    ]) ?? `Set ${path} to ${allowed}.`
  )
}

const typeHint = ({ path, params, command }: Violation): string =>
  byPathEnd(path, [
    ["/parallel", "List the reviews the stage hands out, such as `parallel: [code]`."],
    [
      "/start",
      `OFS requires \`start: { to: <stage-id> }\` (or \`to: [{ stage: <id>, when: ... }]\`).`,
    ],
    [
      "/to",
      `Set \`to: <stage-id>\`, \`to: end\`, or an array of edge objects \`[{ stage: <id>, when: ... }]\`.`,
    ],
  ]) ?? `Change ${path} to a ${String(params.type ?? "valid value")} (see \`${command}\`).`

const isCheckCommand = (path: string) => path.includes("/steps/") && path.endsWith("/run")

function forbiddenValueHint({ path, command }: Violation): string {
  if (isCheckCommand(path))
    return `Check commands must not run git commit/push or agent permission-bypass flags.`
  if (path.includes("/sections"))
    return `Protected Plan sections (decided-with-you, your-turn) cannot be omitted or moved.`
  return `Remove the forbidden value at ${path} (see \`${command}\`).`
}

const patternHint = ({ path, params }: Violation): string =>
  isCheckCommand(path)
    ? `Check commands must not invoke git commit/push or agent permission-bypass flags.`
    : `Update ${path} to match pattern ${String(params.pattern ?? "")}.`

function shapeHint({ path, command }: Violation): string {
  if (path.endsWith("/start") || path.endsWith("/to"))
    return `Use a valid OFS stage transition: \`start: { to: <stage> }\` and \`to: <stage> | end | [{ stage, when }]\`.`
  if (path.includes("/sections"))
    return `Plan section edits must use \`{ add | move | omit | component, after | before }\` and cannot omit or move protected slots.`
  return `Check ${path} against \`${command}\`.`
}

const HINT_BY_KEYWORD: ReadonlyMap<string, (violation: Violation) => string> = new Map([
  ["additionalProperties", unknownPropertyHint],
  ["unevaluatedProperties", unknownPropertyHint],
  ["required", missingPropertyHint],
  ["enum", allowedValuesHint],
  ["const", constantHint],
  ["type", typeHint],
  ["not", forbiddenValueHint],
  ["pattern", patternHint],
])

export function buildAjvFixHint(e: ErrorObject, ref: string): string {
  const violation: Violation = {
    path: e.instancePath || "/",
    params: e.params as Record<string, unknown>,
    command: schemaHintCommand(ref),
  }
  return (HINT_BY_KEYWORD.get(e.keyword) ?? shapeHint)(violation)
}
