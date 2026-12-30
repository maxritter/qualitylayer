// How a cross-file rule reports: its diagnostic, the line it stands on and what to do about it.
import type { FactoryDiagnostic } from "../../../factory-contracts.ts"
import { trimEndWhile } from "../../text-boundaries.ts"
import type { ParsedYamlDocument } from "../yaml-cst.ts"
import { decodeJsonPointer, yamlPositionAt } from "../yaml-position.ts"
import type { LoadedFactoryTree } from "./tree.ts"

const RULE_FIX_HINTS: Readonly<Record<string, string>> = {
  "ql.profile": "Add an `x-qualitylayer:` block with `profile: 1` to factory.yaml.",
  "ql.surface":
    "Add `x-qualitylayer: { surface: plan | build | simplify | checks | reviews | verify | stage }` to this stage.",
  "ql.icon": "Name another icon, or leave `icon` out for the stage's usual mark.",
  "ql.gate-kind": "Add `x-qualitylayer: { kind: approve | publish | handoff }` to this gate.",
  "ql.location":
    "Move `x-qualitylayer` to a supported location (root, blueprint, stage, gate, edge, worker, automation, runner, webhook, or import).",
  "ql.binding":
    "Add `x-qualitylayer: { uses: planner | builder | reviewer | second-opinion | design-reviewer }` (or `pin:`) in worker.md frontmatter.",
  "ql.runner":
    "Use `ql/local-shell`, `ql/local-cli`, or declare `runners/<name>.yaml` with `x-qualitylayer.type`.",
  "ofs.code-forge": "Add `codeForge: <name>` to every entry under `repositories:`.",
  "ofs.foreman":
    "Set `workerRole: foreman` on exactly one worker under `workers/<name>/worker.md`.",
  "ofs.root-worker": "Set `blueprint.worker` to the foreman worker's folder name.",
  "ofs.spawnable-by":
    "Remove `spawnableBy` from worker.md when `blueprint:` defines the stage graph.",
  "ofs.stage-unique": "Rename duplicate stages so every stage key is unique across the blueprint.",
  "ofs.stage-worker": "Create `workers/<name>/worker.md` or reference an existing worker key.",
  "ofs.prompt-file":
    "Point `prompt.file` at a relative Markdown file inside this factory directory.",
  "ofs.edge-target":
    "Point `start.to` / `stage.to` at an existing stage key in the same scope (or `end` for stage transitions).",
  "ofs.end-reachable": "Ensure at least one path from `start` reaches `to: end`.",
  "ofs.automation-stage": "Set `stage:` in automation.md to a declared blueprint stage key.",
  "ofs.automation-worker": "Set `worker:` in automation.md to an existing `workers/<name>` key.",
  "ofs.schedule-name": "Give each inline schedule trigger a distinct `name:`.",
  "ofs.runner": "Declare `runners/<name>.yaml` or reference a built-in runner.",
  "ql.param-choices": "Remove duplicate values from `choices:`.",
  "ql.param-default":
    "Set `default:` to one of the declared `choices` (or within `min`..`max` for numbers).",
  "ql.param-ref":
    "Declare the parameter under `x-qualitylayer.parameters` and ensure its allowed values match this field.",
  "ql.param-meta":
    "Point `stage:` at a declared stage key, and `group:` / `supersededBy:` at other declared parameters.",
  "ql.local-tools":
    "Match `localTools: [...]` 1:1 with every `{tool:<name>}` placeholder in `run`.",
  "ql.stage-key":
    "Use lowercase kebab-case stage keys (`^[a-z][a-z0-9-]*$`, e.g. `pre-pr` instead of `Pre_PR`).",
  "ql.single-writer":
    "Assign all write-capable stages (`build` or `writes: workspace`) to a single non-read-only worker.",
  "ql.review-worker": "Assign review passes to an independent worker other than the write foreman.",
  "ql.final-gate":
    "Declare exactly one `final: true` approve gate (without `when`) on the `verify` stage.",
  "ql.publish-gate":
    "Point `pr.create.gate` at a `kind: publish` gate with `action: pr.create` and include an `x-qualitylayer.pr` block.",
  "ql.merge":
    "Set `x-qualitylayer.pr.merge: own-on-request` when using a `pr.merge-own` publish gate.",
  "ql.automation":
    "Automation factories cannot declare `triggers.from` and require at least one `automations/<name>/automation.md`.",
  "ql.round":
    "In a background factory with a trigger, keep to `surface: stage` and `surface: checks`: give each stage a prompt, a `suite` or `work`, and no `parallel` reviews.",
  "ql.environment":
    "Declare `environment: { parts: { api: { run, ready } } }`. A line may use `{port}` for its own part and `{port:<part>}` for another; only a `shared: true` part sets `port`.",
  "ql.sections":
    "Keep `done-means` when verify/checks/reviews exist, place section edits in one spot on a `plan` stage, and reference existing section anchors.",
  "ql.page":
    "Write one `## Title` per section, with a hint below it. On a plan, build or verify stage, set `page: pages/<name>.md`.",
  "ql.edge-gate":
    "Reference a declared gate on this stage, and only use `fact: gate.skipped` on gates that declare `skipWhen`.",
  "ql.surface-count": "Keep at most one `plan`, `build`, and `verify` stage per factory.",
}

export function addDiag(
  out: FactoryDiagnostic[],
  code: string,
  file: string,
  message: string,
): void {
  out.push({ severity: "error", code, file, message })
}

const isSpace = (character: string) => /\s/.test(character)

/** `fileSpec.replace(/\s+edit\s+\d+$/, "")`, scanned back from the end without backtracking. */
function withoutEditSuffix(fileSpec: string): string {
  const digits = trimEndWhile(fileSpec, (character) => character >= "0" && character <= "9")
  if (digits.length === fileSpec.length) return fileSpec
  const beforeDigits = trimEndWhile(digits, isSpace)
  if (beforeDigits.length === digits.length || !beforeDigits.endsWith("edit")) return fileSpec
  const beforeEdit = beforeDigits.slice(0, -"edit".length)
  const kept = trimEndWhile(beforeEdit, isSpace)
  return kept.length === beforeEdit.length ? fileSpec : kept
}

const SIDECAR_DOCUMENTS: readonly {
  pattern: RegExp
  parsedOf: (model: LoadedFactoryTree, name: string) => ParsedYamlDocument | null | undefined
}[] = [
  {
    pattern: /^workers\/([^/]+)\/worker\.md$/,
    parsedOf: (model, name) => model.workers[name]?.parsed,
  },
  {
    pattern: /^automations\/([^/]+)\/automation\.md$/,
    parsedOf: (model, name) => model.automations[name]?.parsed,
  },
  {
    pattern: /^runners\/([^/]+)\.yaml$/,
    parsedOf: (model, name) => model.runnersParsed[name],
  },
]

/** The parsed YAML behind a file of the factory, when a line in it can be named. */
function parsedDocumentOf(
  model: LoadedFactoryTree,
  file: string,
): ParsedYamlDocument | null | undefined {
  if (file === "factory.yaml") return model.factoryParsed
  for (const { pattern, parsedOf } of SIDECAR_DOCUMENTS) {
    const name = pattern.exec(file)?.[1]
    if (name) return parsedOf(model, name)
  }
  return model.prompts[file]?.parsed
}

function resolveDiagPosition(
  model: LoadedFactoryTree,
  fileSpec: string,
): { line?: number; column?: number } {
  const cleanSpec = withoutEditSuffix(fileSpec)
  const hashIdx = cleanSpec.indexOf("#")
  const file = hashIdx === -1 ? cleanSpec : cleanSpec.slice(0, hashIdx)
  const segments = decodeJsonPointer(hashIdx === -1 ? "" : cleanSpec.slice(hashIdx + 1))
  if (file === "factory.yaml" && segments.length > 0) {
    const exact = yamlPositionAt(model.overlayFactoryParsed, segments, { strict: true })
    if (exact) return exact
  }
  return yamlPositionAt(parsedDocumentOf(model, file), segments) ?? {}
}

/** Adds the line, the column and the rule's hint to the diagnostics that lack them. */
export function enrichDiagnostics(
  model: LoadedFactoryTree,
  diagnostics: readonly FactoryDiagnostic[],
): void {
  for (const diagnostic of diagnostics) {
    if (diagnostic.line === undefined) {
      const { line, column } = resolveDiagPosition(model, diagnostic.file)
      if (line !== undefined) diagnostic.line = line
      if (column !== undefined) diagnostic.column ??= column
    }
    if (!diagnostic.hint && Object.hasOwn(RULE_FIX_HINTS, diagnostic.code)) {
      diagnostic.hint = RULE_FIX_HINTS[diagnostic.code]
    }
  }
}
