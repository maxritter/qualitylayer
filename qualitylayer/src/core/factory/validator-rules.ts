// Complete TypeScript port of all 43+ OFS §5 and QualityLayer cross-file semantic rules
// from `factory-lint.mjs`, plus v3 component references and OFS §3 scorers/benchmarks checks.
import { normalize } from "node:path"
import type { ComponentRef, FactoryDiagnostic, PlanSectionEdit } from "../../factory-contracts.ts"
import { trimEndWhile } from "../text-boundaries.ts"
import type { ComponentReferenceSite } from "./components/expand.ts"
import { ICON_NAMES } from "./icon-names.ts"
import { parsePageOutline, unknownIcon } from "./page-outline.ts"
import { pageSites } from "./page-sources.ts"
import { planEditProblems } from "./plan-sections.ts"
import { type AjvSourceContext, validateOfsSchema, validateQlDef } from "./schemas.ts"
import { parseSectionEdits } from "./validator-spec.ts"
import {
  decodeJsonPointer,
  type FrontmatterDocument,
  type ParsedYamlDocument,
  yamlPositionAt,
} from "./yaml-cst.ts"

const EXT = "x-qualitylayer"
const MODES: readonly unknown[] = ["off", "auto", "always"]
const BOOLEANS: readonly unknown[] = [true, false]
const ROLES: readonly unknown[] = ["ql/planner", "ql/builder", "ql/reviewer", "ql/fast"]
const SESSION_STARTS: readonly unknown[] = ["inherit", "continue", "fresh", "same"]
const PR_MODES: readonly unknown[] = ["draft", "ready"]

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export type LoadedFactoryTree = {
  factory: Record<string, unknown> | null
  factoryParsed?: ParsedYamlDocument | null
  overlayFactoryParsed?: ParsedYamlDocument | null
  workers: Record<string, FrontmatterDocument>
  automations: Record<string, FrontmatterDocument>
  runners: Record<string, Record<string, unknown> | null>
  runnersParsed?: Record<string, ParsedYamlDocument | null>
  webhooks: Record<string, Record<string, unknown> | null>
  webhooksParsed?: Record<string, ParsedYamlDocument | null>
  imports: Record<string, Record<string, unknown> | null>
  importsParsed?: Record<string, ParsedYamlDocument | null>
  prompts: Record<string, FrontmatterDocument>
  /** The page outlines, by path: `pages/plan.md`. */
  pages: Record<string, string>
  scorers: Record<string, { file: string; doc: FrontmatterDocument }>
  benchmarkSuites: Record<
    string,
    { file: string; value: Record<string, unknown> | null; parsed?: ParsedYamlDocument | null }
  >
  benchmarkTasks: Record<
    string,
    {
      file: string
      value: Record<string, unknown> | null
      parsed?: ParsedYamlDocument | null
    }
  >
  has: (relPath: string) => boolean
}

type FlatScope = {
  path: string
  worker: unknown
  start: Record<string, unknown> | null
  stages: Record<string, Record<string, unknown>>
}

type FlatStage = {
  key: string
  stage: Record<string, unknown>
  scope: FlatScope
  path: string
}

const edgesOf = (to: unknown): Record<string, unknown>[] => {
  if (typeof to === "string") return [{ stage: to }]
  if (Array.isArray(to)) return to.filter(isRecord)
  return []
}

function collectScopes(blueprint: unknown): FlatScope[] {
  const out: FlatScope[] = []
  const walk = (scope: Record<string, unknown>, path: string, worker: unknown) => {
    const rawStages = isRecord(scope.stages) ? scope.stages : {}
    const stages: Record<string, Record<string, unknown>> = {}
    for (const [k, v] of Object.entries(rawStages)) {
      if (isRecord(v)) stages[k] = v
    }
    out.push({ path, worker, start: isRecord(scope.start) ? scope.start : null, stages })
    for (const [key, stage] of Object.entries(stages)) {
      if (isRecord(stage.stages)) walk(stage, `${path}/stages/${key}`, stage.worker)
    }
  }
  if (isRecord(blueprint)) walk(blueprint, "/blueprint", blueprint.worker)
  return out
}

function extensionPaths(value: unknown, path = "", out: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const [at, item] of value.entries()) extensionPaths(item, `${path}/${at}`, out)
  } else if (isRecord(value)) {
    for (const [key, inner] of Object.entries(value)) {
      if (key === EXT) out.push(`${path}/${EXT}`)
      else extensionPaths(inner, `${path}/${key}`, out)
    }
  }
  return out
}

function paramRefsIn(
  value: unknown,
  out: Record<string, unknown>[] = [],
): Record<string, unknown>[] {
  if (Array.isArray(value)) {
    for (const item of value) paramRefsIn(item, out)
  } else if (isRecord(value)) {
    if (typeof value.param === "string") out.push(value)
    for (const inner of Object.values(value)) paramRefsIn(inner, out)
  }
  return out
}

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
  "ql.automation-grants":
    "Add every publish gate action used by this factory to `x-qualitylayer.grants` in automation.md.",
  "ql.sections":
    "Keep `done-means` when verify/checks/reviews exist, place section edits in one spot on a `plan` stage, and reference existing section anchors.",
  "ql.page":
    "Write one `## Title` per section, with a hint below it. On a plan, build or verify stage, set `page: pages/<name>.md`.",
  "ql.edge-gate":
    "Reference a declared gate on this stage, and only use `fact: gate.skipped` on gates that declare `skipWhen`.",
  "ql.surface-count": "Keep at most one `plan`, `build`, and `verify` stage per factory.",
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

function resolveDiagPosition(
  model: LoadedFactoryTree,
  fileSpec: string,
): { line?: number; column?: number } {
  const cleanSpec = withoutEditSuffix(fileSpec)
  const hashIdx = cleanSpec.indexOf("#")
  const baseFile = hashIdx === -1 ? cleanSpec : cleanSpec.slice(0, hashIdx)
  const pointer = hashIdx === -1 ? "" : cleanSpec.slice(hashIdx + 1)
  const segments = decodeJsonPointer(pointer)

  if (baseFile === "factory.yaml") {
    if (model.overlayFactoryParsed && segments.length > 0) {
      const exact = yamlPositionAt(model.overlayFactoryParsed, segments, { strict: true })
      if (exact) return exact
    }
    const pos = yamlPositionAt(model.factoryParsed, segments)
    if (pos) return pos
  }
  const workerMatch = /^workers\/([^/]+)\/worker\.md$/.exec(baseFile)
  if (workerMatch?.[1]) {
    const pos = yamlPositionAt(model.workers[workerMatch[1]]?.parsed, segments)
    if (pos) return pos
  }
  const autoMatch = /^automations\/([^/]+)\/automation\.md$/.exec(baseFile)
  if (autoMatch?.[1]) {
    const pos = yamlPositionAt(model.automations[autoMatch[1]]?.parsed, segments)
    if (pos) return pos
  }
  if (model.prompts[baseFile]) {
    const pos = yamlPositionAt(model.prompts[baseFile]?.parsed, segments)
    if (pos) return pos
  }
  const runnerMatch = /^runners\/([^/]+)\.yaml$/.exec(baseFile)
  if (runnerMatch?.[1]) {
    const pos = yamlPositionAt(model.runnersParsed?.[runnerMatch[1]], segments)
    if (pos) return pos
  }
  return {}
}

function addDiag(out: FactoryDiagnostic[], code: string, file: string, message: string): void {
  out.push({ severity: "error", code, file, message })
}

/** What the factory's own factory.yaml says at `path`, without what it inherits. */
function ownAt(model: LoadedFactoryTree, path: string): Record<string, unknown> {
  let at: unknown = (model.overlayFactoryParsed ?? model.factoryParsed)?.value
  for (const key of decodeJsonPointer(path)) at = isRecord(at) ? at[String(key)] : undefined
  return isRecord(at) ? at : {}
}

/** Every `icon:` of factory.yaml that the App has no drawing for: it shows a plain mark instead. */
function checkIcons(value: unknown, path: string, out: FactoryDiagnostic[]): void {
  if (Array.isArray(value)) {
    for (const [at, item] of value.entries()) checkIcons(item, `${path}/${at}`, out)
    return
  }
  if (!isRecord(value)) return
  for (const [key, item] of Object.entries(value)) {
    const at = `${path}/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`
    if (key !== "icon" || typeof item !== "string") checkIcons(item, at, out)
    else if (!ICON_NAMES.some((name) => name === item))
      out.push({
        severity: "warning",
        code: "ql.icon",
        file: `factory.yaml#${at}`,
        message: unknownIcon(item),
      })
  }
}

/** A stage's page: the file is there, its outline reads without an error, and its blocks exist. */
function checkPage(
  model: LoadedFactoryTree,
  file: string,
  at: { surface: unknown; path: string; promptExt: Record<string, unknown> | null },
  out: FactoryDiagnostic[],
  componentSites: ComponentReferenceSite[],
): void {
  const { surface } = at
  const where = `factory.yaml#${at.path}`
  const own = ownAt(model, `${at.path}/${EXT}`)
  const replaced = [
    ...(own.sections !== undefined || at.promptExt?.sections !== undefined ? ["sections"] : []),
    ...(surface === "plan" && own.blocks !== undefined ? ["blocks"] : []),
  ]
  if (replaced.length > 0)
    out.push({
      severity: "warning",
      code: "ql.page",
      file: where,
      message: `"page" takes the place of ${replaced.map((key) => `"${key}"`).join(" and ")} on this stage. Name them in ${file} and take them out here.`,
    })
  const text = model.pages[file]
  if (text === undefined) {
    addDiag(out, "ql.page", where, `no ${file} in this factory`)
    return
  }
  if (surface !== "plan" && surface !== "build" && surface !== "verify") return
  const outline = parsePageOutline(text, surface)
  for (const { line, message } of outline.problems)
    out.push({ severity: "error", code: "ql.page", file, line, message })
  componentSites.push(...pageSites(outline, file))
}

/** Validates OFS schemas, QL schemas, OFS §5 cross-file rules, QL cross-file rules, and collects component refs. */
/** Section B placement metadata: `stage`, `group` and `supersededBy` name things that exist. */
function lintParamMeta(
  id: string,
  param: Record<string, unknown>,
  where: string,
  params: Record<string, unknown>,
  stageKeys: ReadonlySet<string>,
  out: FactoryDiagnostic[],
): void {
  if (typeof param.stage === "string" && !stageKeys.has(param.stage)) {
    addDiag(out, "ql.param-meta", where, `stage ${param.stage} is no stage of this factory`)
  }
  const named = [
    ...(typeof param.group === "string" ? [param.group] : []),
    ...(Array.isArray(param.supersededBy) ? param.supersededBy.map(String) : []),
  ]
  for (const other of named) {
    if (other === id) addDiag(out, "ql.param-meta", where, `${id} cannot name itself`)
    else if (!isRecord(params[other])) {
      addDiag(out, "ql.param-meta", where, `parameter ${other} is not declared`)
    }
  }
}

export function runFactoryValidationRules(
  model: LoadedFactoryTree,
  out: FactoryDiagnostic[],
): { componentSites: ComponentReferenceSite[] } {
  const componentSites: ComponentReferenceSite[] = []
  const doc = model.factory
  if (!doc) return { componentSites }

  const startDiagIdx = out.length
  const factorySrc = (basePath: readonly (string | number)[]): AjvSourceContext => ({
    parsed: model.factoryParsed,
    overlayParsed: model.overlayFactoryParsed,
    basePath,
  })

  // 1 & 2: Schema checks on factory.yaml and sidecars.
  validateOfsSchema("factory.schema.json", doc, "factory.yaml", out, factorySrc([]))
  const root = doc[EXT]
  if (root === undefined) {
    addDiag(
      out,
      "ql.profile",
      "factory.yaml",
      "no x-qualitylayer block: readable as OFS, not runnable as a QualityLayer factory",
    )
  } else {
    validateQlDef("factoryRoot", root, `factory.yaml#/${EXT}`, out, factorySrc([EXT]))
  }

  const known = new Set<string>([`/${EXT}`])
  if (isRecord(doc.blueprint) && doc.blueprint[EXT] !== undefined) {
    known.add(`/blueprint/${EXT}`)
    validateQlDef(
      "blueprintExt",
      doc.blueprint[EXT],
      `factory.yaml#/blueprint/${EXT}`,
      out,
      factorySrc(["blueprint", EXT]),
    )
  }

  const allScopes = collectScopes(doc.blueprint)
  const stageList: FlatStage[] = []
  for (const scope of allScopes) {
    const scopeSegs = decodeJsonPointer(scope.path)
    for (const [at, edge] of edgesOf(scope.start?.to).entries()) {
      if (edge[EXT] !== undefined) {
        known.add(`${scope.path}/start/to/${at}/${EXT}`)
        validateQlDef(
          "edge",
          edge[EXT],
          `factory.yaml#${scope.path}/start/to/${at}/${EXT}`,
          out,
          factorySrc([...scopeSegs, "start", "to", at, EXT]),
        )
      }
    }
    for (const [key, stage] of Object.entries(scope.stages)) {
      const path = `${scope.path}/stages/${key}`
      const stageSegs = [...scopeSegs, "stages", key]
      stageList.push({ key, stage, scope, path })
      if (stage[EXT] !== undefined) {
        known.add(`${path}/${EXT}`)
        validateQlDef(
          "stage",
          stage[EXT],
          `factory.yaml#${path}/${EXT}`,
          out,
          factorySrc([...stageSegs, EXT]),
        )
      } else if (root !== undefined) {
        addDiag(out, "ql.surface", `factory.yaml#${path}`, "no x-qualitylayer.surface")
      }
      if (isRecord(stage.gates)) {
        for (const [name, gate] of Object.entries(stage.gates)) {
          if (isRecord(gate) && gate[EXT] !== undefined) {
            known.add(`${path}/gates/${name}/${EXT}`)
            validateQlDef(
              "gate",
              gate[EXT],
              `factory.yaml#${path}/gates/${name}/${EXT}`,
              out,
              factorySrc([...stageSegs, "gates", name, EXT]),
            )
          } else if (root !== undefined) {
            addDiag(
              out,
              "ql.gate-kind",
              `factory.yaml#${path}/gates/${name}`,
              "no x-qualitylayer.kind",
            )
          }
        }
      }
      for (const [at, edge] of edgesOf(stage.to).entries()) {
        if (edge[EXT] !== undefined) {
          known.add(`${path}/to/${at}/${EXT}`)
          validateQlDef(
            "edge",
            edge[EXT],
            `factory.yaml#${path}/to/${at}/${EXT}`,
            out,
            factorySrc([...stageSegs, "to", at, EXT]),
          )
        }
      }
    }
  }

  checkIcons(doc, "", out)

  for (const path of extensionPaths(doc)) {
    if (!known.has(path)) {
      addDiag(
        out,
        "ql.location",
        `factory.yaml#${path}`,
        "x-qualitylayer is not read at this place",
      )
    }
  }

  for (const [name, worker] of Object.entries(model.workers)) {
    const where = `workers/${name}/worker.md`
    if (worker.frontmatter === null) continue
    validateOfsSchema("worker.schema.json", worker.frontmatter, where, out, {
      parsed: worker.parsed,
      basePath: [],
    })
    if (worker.frontmatter[EXT] !== undefined) {
      validateQlDef("worker", worker.frontmatter[EXT], `${where}#/${EXT}`, out, {
        parsed: worker.parsed,
        basePath: [EXT],
      })
    } else if (root !== undefined) {
      addDiag(
        out,
        "ql.binding",
        where,
        "no x-qualitylayer.uses or pin: this machine cannot staff the worker",
      )
    }
  }

  for (const [name, automation] of Object.entries(model.automations)) {
    const where = `automations/${name}/automation.md`
    if (automation.frontmatter === null) continue
    validateOfsSchema("automation.schema.json", automation.frontmatter, where, out, {
      parsed: automation.parsed,
      basePath: [],
    })
    if (automation.frontmatter[EXT] !== undefined) {
      validateQlDef("automation", automation.frontmatter[EXT], `${where}#/${EXT}`, out, {
        parsed: automation.parsed,
        basePath: [EXT],
      })
    }
  }

  for (const [name, runner] of Object.entries(model.runners)) {
    if (runner === null) continue
    const parsedRunner = model.runnersParsed?.[name]
    validateOfsSchema("runner.schema.json", runner, `runners/${name}.yaml`, out, {
      parsed: parsedRunner,
      basePath: [],
    })
    if (runner[EXT] !== undefined) {
      validateQlDef("runner", runner[EXT], `runners/${name}.yaml#/${EXT}`, out, {
        parsed: parsedRunner,
        basePath: [EXT],
      })
    } else if (root !== undefined) {
      addDiag(
        out,
        "ql.runner",
        `runners/${name}.yaml`,
        "no x-qualitylayer.type: a sandbox runner this local engine cannot provide",
      )
    }
  }

  for (const [name, webhook] of Object.entries(model.webhooks)) {
    if (webhook === null) continue
    const parsedWebhook = model.webhooksParsed?.[name]
    validateOfsSchema("webhook.schema.json", webhook, `webhooks/${name}.yaml`, out, {
      parsed: parsedWebhook,
      basePath: [],
    })
    if (webhook[EXT] !== undefined) {
      validateQlDef("webhook", webhook[EXT], `webhooks/${name}.yaml#/${EXT}`, out, {
        parsed: parsedWebhook,
        basePath: [EXT],
      })
    }
  }

  for (const [name, imported] of Object.entries(model.imports)) {
    if (imported === null) continue
    const parsedImport = model.importsParsed?.[name]
    validateOfsSchema("import.schema.json", imported, `imports/${name}.yaml`, out, {
      parsed: parsedImport,
      basePath: [],
    })
    if (imported[EXT] !== undefined) {
      validateQlDef("importExt", imported[EXT], `imports/${name}.yaml#/${EXT}`, out, {
        parsed: parsedImport,
        basePath: [EXT],
      })
    }
  }

  for (const [where, prompt] of Object.entries(model.prompts)) {
    if (prompt.frontmatter !== null) {
      validateQlDef("stagePromptFrontmatter", prompt.frontmatter, where, out, {
        parsed: prompt.parsed,
        basePath: [],
      })
    }
  }

  // OFS §3: validate scorers/<slug>/scorer.md and benchmarks/<suite>/{suite,tasks/*}.yaml
  for (const scorer of Object.values(model.scorers)) {
    if (scorer.doc.frontmatter !== null) {
      validateOfsSchema("scorer.schema.json", scorer.doc.frontmatter, scorer.file, out, {
        parsed: scorer.doc.parsed,
        basePath: [],
      })
    }
  }
  for (const suite of Object.values(model.benchmarkSuites)) {
    if (suite.value !== null) {
      validateOfsSchema("benchmark-suite.schema.json", suite.value, suite.file, out, {
        parsed: suite.parsed,
        basePath: [],
      })
    }
  }
  for (const task of Object.values(model.benchmarkTasks)) {
    if (task.value !== null) {
      validateOfsSchema("benchmark-task.schema.json", task.value, task.file, out, {
        parsed: task.parsed,
        basePath: [],
      })
    }
  }

  // 3a: Open Factory Spec cross-file rules (SPEC.md §5.1 to §5.5).
  const forges = Array.isArray(doc.codeForges) ? doc.codeForges : []
  const repos = Array.isArray(doc.repositories) ? doc.repositories.filter(isRecord) : []
  if (forges.length > 1 && repos.some((repo) => !repo.codeForge)) {
    addDiag(
      out,
      "ofs.code-forge",
      "factory.yaml",
      "several code forges: every repository must name its own",
    )
  }

  const foremen = Object.entries(model.workers)
    .filter(([, w]) => w.frontmatter?.workerRole === "foreman")
    .map(([name]) => name)
  if (foremen.length !== 1) {
    addDiag(
      out,
      "ofs.foreman",
      "workers/",
      `exactly one foreman is needed, found ${foremen.length}`,
    )
  }

  if (isRecord(doc.blueprint)) {
    if (doc.blueprint.worker !== foremen[0]) {
      addDiag(
        out,
        "ofs.root-worker",
        "factory.yaml#/blueprint/worker",
        "the root scope's worker must be the foreman",
      )
    }
    for (const [name, worker] of Object.entries(model.workers)) {
      if (worker.frontmatter?.spawnableBy !== undefined) {
        addDiag(
          out,
          "ofs.spawnable-by",
          `workers/${name}/worker.md`,
          "spawnableBy is not allowed beside a blueprint",
        )
      }
    }
  }

  const seenStages = new Set<string>()
  for (const { key, stage, scope, path } of stageList) {
    if (seenStages.has(key)) {
      addDiag(
        out,
        "ofs.stage-unique",
        `factory.yaml#${path}`,
        "stage names are unique across the whole blueprint",
      )
    }
    seenStages.add(key)
    if (
      typeof stage.worker === "string" &&
      !stage.extends &&
      !model.workers[stage.worker] &&
      !stage.worker.includes("/")
    ) {
      addDiag(
        out,
        "ofs.stage-worker",
        `factory.yaml#${path}/worker`,
        `no workers/${stage.worker}/worker.md`,
      )
    }
    const promptObj = isRecord(stage.prompt) ? stage.prompt : null
    const file = promptObj && typeof promptObj.file === "string" ? promptObj.file : null
    if (file !== null) {
      const inside = !normalize(file).startsWith("..") && !file.startsWith("/")
      if (!inside || !model.has(file)) {
        addDiag(
          out,
          "ofs.prompt-file",
          `factory.yaml#${path}/prompt`,
          `${file} is not a file inside the factory root`,
        )
      }
    }
    for (const edge of edgesOf(stage.to)) {
      const target = String(edge.stage ?? "")
      if (target !== "end" && !(target in scope.stages)) {
        addDiag(
          out,
          "ofs.edge-target",
          `factory.yaml#${path}/to`,
          `${target} is no stage of this scope`,
        )
      }
    }
  }

  for (const scope of allScopes) {
    const entry = edgesOf(scope.start?.to)
    for (const edge of entry) {
      const target = String(edge.stage ?? "")
      if (target === "end" || !(target in scope.stages)) {
        addDiag(
          out,
          "ofs.edge-target",
          `factory.yaml#${scope.path}/start`,
          `${target} is no stage of this scope`,
        )
      }
    }
    const reached = new Set<string>()
    const queue = entry.map((edge) => String(edge.stage ?? ""))
    let ends = false
    while (queue.length > 0) {
      const at = queue.shift()
      if (at === undefined) break
      if (at === "end") {
        ends = true
        continue
      }
      if (reached.has(at) || !(at in scope.stages)) continue
      reached.add(at)
      queue.push(...edgesOf(scope.stages[at]?.to).map((edge) => String(edge.stage ?? "")))
    }
    if (!ends) {
      addDiag(
        out,
        "ofs.end-reachable",
        `factory.yaml#${scope.path}`,
        "end cannot be reached from start",
      )
    }
  }

  const stageKeys = new Set(stageList.map((entry) => entry.key))
  for (const [name, automation] of Object.entries(model.automations)) {
    const fm = automation.frontmatter ?? {}
    const where = `automations/${name}/automation.md`
    if (typeof fm.stage === "string" && !stageKeys.has(fm.stage)) {
      addDiag(out, "ofs.automation-stage", where, `${fm.stage} is no stage of the blueprint`)
    }
    if (typeof fm.worker === "string" && !model.workers[fm.worker] && !fm.worker.includes("/")) {
      addDiag(out, "ofs.automation-worker", where, `no workers/${fm.worker}/worker.md`)
    }
    const triggers = Array.isArray(fm.triggers) ? fm.triggers.filter(isRecord) : []
    const unnamed = triggers.filter((t) => isRecord(t.schedule) && !t.schedule.name)
    if (unnamed.length > 1) {
      addDiag(out, "ofs.schedule-name", where, "at most one inline schedule may omit its name")
    }
  }

  const workerDefaults = isRecord(doc.workerDefaults) ? doc.workerDefaults : null
  const runnerRefs = [
    workerDefaults?.runner,
    ...Object.values(model.workers).map((w) => w.frontmatter?.runner),
  ]
  for (const ref of runnerRefs) {
    if (typeof ref === "string" && !ref.includes("/") && !model.runners[ref]) {
      addDiag(out, "ofs.runner", "factory.yaml", `no runners/${ref}.yaml`)
    }
  }

  if (!isRecord(root)) return { componentSites }

  // 3b: QualityLayer cross-file rules.
  const params = isRecord(root.parameters) ? root.parameters : {}
  const checksObj = isRecord(root.checks) ? root.checks : {}
  const suites = isRecord(checksObj.suites) ? checksObj.suites : {}
  const reviews = isRecord(root.reviews) ? root.reviews : {}
  const kind = typeof root.kind === "string" ? root.kind : "task"

  const choicesOf = (param: unknown): unknown[] => {
    if (!isRecord(param) || !Array.isArray(param.choices)) return []
    return param.choices.map((c) => (typeof c === "string" ? c : isRecord(c) ? c.value : c))
  }

  for (const [id, param] of Object.entries(params)) {
    if (!isRecord(param)) continue
    const where = `factory.yaml#/${EXT}/parameters/${id}`
    const choices = choicesOf(param)
    if (new Set(choices).size !== choices.length) {
      addDiag(out, "ql.param-choices", where, "choices repeat a value")
    }
    if (param.type === "enum" && !choices.includes(param.default)) {
      addDiag(
        out,
        "ql.param-default",
        where,
        `default ${JSON.stringify(param.default)} is not one of the choices`,
      )
    }
    if (
      param.type === "number" &&
      typeof param.default === "number" &&
      ((typeof param.min === "number" && param.default < param.min) ||
        (typeof param.max === "number" && param.default > param.max))
    ) {
      addDiag(out, "ql.param-default", where, "default is outside min and max")
    }
    lintParamMeta(id, param, where, params, stageKeys, out)
  }

  const expects = (
    ref: Record<string, unknown>,
    allowed: readonly unknown[] | null,
    where: string,
  ) => {
    const paramName = String(ref.param ?? "")
    const param = params[paramName]
    if (!isRecord(param)) {
      addDiag(out, "ql.param-ref", where, `parameter ${paramName} is not declared`)
      return
    }
    const values =
      param.type === "boolean" ? [true, false] : param.type === "enum" ? choicesOf(param) : null
    if (allowed && values?.some((v) => !allowed.includes(v))) {
      addDiag(
        out,
        "ql.param-ref",
        where,
        `parameter ${paramName} can yield a value this field does not take (${allowed.join(", ")})`,
      )
    }
    const tested = Array.isArray(ref.in) ? ref.in : ref.is !== undefined ? [ref.is] : []
    for (const value of tested) {
      if (values && !values.includes(value)) {
        addDiag(out, "ql.param-ref", where, `${JSON.stringify(value)} is no value of ${paramName}`)
      }
    }
  }

  for (const ref of paramRefsIn(root)) expects(ref, null, `factory.yaml#/${EXT}`)

  for (const [id, suite] of Object.entries(suites)) {
    if (!isRecord(suite) || !Array.isArray(suite.steps)) continue
    for (const [at, step] of suite.steps.entries()) {
      if (!isRecord(step)) continue
      const where = `factory.yaml#/${EXT}/checks/suites/${id}/steps/${at}`
      if (isRecord(step.mode) && typeof step.mode.param === "string") {
        expects(step.mode, MODES, where)
      }
      if (isRecord(step.enabled) && typeof step.enabled.param === "string") {
        expects(step.enabled, BOOLEANS, where)
      }
      if (typeof step.run === "string") {
        const named = [...step.run.matchAll(/\{tool:([a-z][a-z0-9-]*)\}/g)]
          .map((m) => m[1])
          .filter((t): t is string => t !== undefined)
        const declared = Array.isArray(step.localTools) ? step.localTools.map(String) : []
        if (named.some((n) => !declared.includes(n)) || declared.some((n) => !named.includes(n))) {
          addDiag(
            out,
            "ql.local-tools",
            where,
            "localTools and the {tool:<name>} tokens of run must name the same tools",
          )
        }
      }
      if (typeof step.component === "string") {
        componentSites.push({
          ref: step.component as ComponentRef,
          expectedKinds: ["check"],
          where,
          ...(isRecord(step.with) ? { withParams: step.with } : {}),
          ...(step.onSlice === true ? { requireOnSlice: true } : {}),
        })
      }
    }
  }

  for (const [id, review] of Object.entries(reviews)) {
    if (!isRecord(review)) continue
    const where = `factory.yaml#/${EXT}/reviews/${id}`
    if (isRecord(review.mode) && typeof review.mode.param === "string") {
      expects(review.mode, MODES, where)
    }
    if (isRecord(review.uses) && typeof review.uses.param === "string") {
      expects(review.uses, ROLES, where)
    }
    if (typeof review.worker === "string") {
      if (!model.workers[review.worker]) {
        addDiag(out, "ql.review-worker", where, `no workers/${review.worker}/worker.md`)
      } else if (review.worker === foremen[0]) {
        addDiag(
          out,
          "ql.review-worker",
          where,
          "the worker that builds the change cannot review it",
        )
      }
    }
    if (
      isRecord(review.brief) &&
      typeof review.brief.file === "string" &&
      !model.has(review.brief.file)
    ) {
      addDiag(
        out,
        "ql.brief-file",
        where,
        `${review.brief.file} is not a file inside the factory root`,
      )
    }
    if (typeof review.component === "string") {
      componentSites.push({
        ref: review.component as ComponentRef,
        expectedKinds: ["review", "check"],
        where,
        ...(isRecord(review.with) ? { withParams: review.with } : {}),
      })
    }
  }

  const prObj = isRecord(root.pr) ? root.pr : null
  if (
    prObj &&
    isRecord(prObj.watch) &&
    isRecord(prObj.watch.mode) &&
    typeof prObj.watch.mode.param === "string"
  ) {
    expects(prObj.watch.mode, BOOLEANS, `factory.yaml#/${EXT}/pr/watch`)
  }
  if (prObj && isRecord(prObj.mode) && typeof prObj.mode.param === "string") {
    expects(prObj.mode, PR_MODES, `factory.yaml#/${EXT}/pr/mode`)
  }
  const prRequires = prObj && isRecord(prObj.requires) ? prObj.requires : null
  if (prRequires && Array.isArray(prRequires.suites)) {
    for (const id of prRequires.suites) {
      if (typeof id === "string" && !suites[id]) {
        addDiag(out, "ql.suite-ref", `factory.yaml#/${EXT}/pr/requires`, `no suite ${id}`)
      }
    }
  }
  if (prRequires && Array.isArray(prRequires.reviews)) {
    for (const id of prRequires.reviews) {
      if (typeof id === "string" && !reviews[id]) {
        addDiag(out, "ql.review-ref", `factory.yaml#/${EXT}/pr/requires`, `no review ${id}`)
      }
    }
  }

  const counts: Record<"plan" | "build" | "verify", number> = { plan: 0, build: 0, verify: 0 }
  const writers = new Set<string>()
  const gates: Array<{
    name: string
    gate: Record<string, unknown>
    ext: Record<string, unknown>
    stageExt: Record<string, unknown>
    where: string
  }> = []

  for (const { key, stage, path } of stageList) {
    const ext = isRecord(stage[EXT]) ? stage[EXT] : {}
    const where = `factory.yaml#${path}`
    if (!/^[a-z][a-z0-9-]{1,31}$/.test(key)) {
      addDiag(
        out,
        "ql.stage-key",
        where,
        "QualityLayer stage keys are lower-case kebab, 2 to 32 characters",
      )
    }
    if (ext.surface === "plan" || ext.surface === "build" || ext.surface === "verify") {
      counts[ext.surface]++
    }
    for (const ref of paramRefsIn(ext.when)) expects(ref, null, `${where}/when`)
    if (typeof ext.suite === "string" && !suites[ext.suite]) {
      addDiag(out, "ql.suite-ref", where, `no suite ${ext.suite}`)
    }
    if (Array.isArray(ext.parallel)) {
      for (const id of ext.parallel) {
        if (typeof id === "string" && !reviews[id]) {
          addDiag(out, "ql.review-ref", where, `no review ${id}`)
        }
      }
    }
    const sess = isRecord(ext.session) ? ext.session : null
    if (sess && isRecord(sess.start) && typeof sess.start.param === "string") {
      expects(sess.start, SESSION_STARTS, where)
    }
    if (isRecord(ext.whileBuilding) && isRecord(ext.whileBuilding.when)) {
      expects(ext.whileBuilding.when, null, `${where}/whileBuilding/when`)
    }
    if (ext.surface === "build" || sess?.writes === "workspace") {
      if (typeof stage.worker === "string") writers.add(stage.worker)
    }

    if (
      typeof ext.runner === "string" &&
      !ext.runner.startsWith("ql/") &&
      !model.runners[ext.runner]
    ) {
      addDiag(out, "ql.runner", where, `no runners/${ext.runner}.yaml`)
    }
    const runnerExt = typeof ext.runner === "string" ? model.runners[ext.runner]?.[EXT] : undefined
    const runnerType =
      ext.runner === "ql/local-shell"
        ? "local-shell"
        : ext.runner === "ql/local-cli"
          ? "local-cli"
          : isRecord(runnerExt)
            ? runnerExt.type
            : undefined
    if (ext.surface === "checks" && runnerType && runnerType !== "local-shell") {
      addDiag(out, "ql.runner", where, "a checks stage runs on a local-shell runner")
    }

    const promptFile =
      isRecord(stage.prompt) && typeof stage.prompt.file === "string" ? stage.prompt.file : null
    const promptDoc = promptFile ? model.prompts[promptFile] : undefined
    const promptExt =
      promptDoc?.frontmatter && isRecord(promptDoc.frontmatter[EXT])
        ? promptDoc.frontmatter[EXT]
        : null
    const fromFile = promptExt?.sections
    if (fromFile !== undefined && ext.surface !== "plan") {
      addDiag(out, "ql.sections", where, "section edits belong to a plan stage")
    }
    if (fromFile !== undefined && ext.sections !== undefined) {
      addDiag(
        out,
        "ql.sections",
        where,
        "section edits are given twice: in the prompt file and on the stage",
      )
    }

    // Collect stage-level component references
    if (typeof ext.component === "string") {
      componentSites.push({
        ref: ext.component as ComponentRef,
        expectedKinds: ["stage"],
        where,
      })
    }
    if (typeof ext.page === "string")
      checkPage(model, ext.page, { surface: ext.surface, path, promptExt }, out, componentSites)
    if (Array.isArray(ext.blocks) && !(ext.surface === "plan" && ext.page !== undefined)) {
      for (const block of ext.blocks) {
        if (typeof block === "string") {
          componentSites.push({
            ref: block as ComponentRef,
            expectedKinds: ["plan-block", "build-block", "check", "review", "verify-block"],
            where,
          })
        }
      }
    }
    if (isRecord(ext.whileBuilding)) {
      if (Array.isArray(ext.whileBuilding.onSlice)) {
        for (const checkRef of ext.whileBuilding.onSlice) {
          if (typeof checkRef === "string") {
            componentSites.push({
              ref: checkRef as ComponentRef,
              expectedKinds: ["check"],
              where: `${where}/whileBuilding/onSlice`,
              requireOnSlice: true,
            })
          }
        }
      }
      if (Array.isArray(ext.whileBuilding.onTurnEnd)) {
        for (const checkRef of ext.whileBuilding.onTurnEnd) {
          if (typeof checkRef === "string") {
            componentSites.push({
              ref: checkRef as ComponentRef,
              expectedKinds: ["check"],
              where: `${where}/whileBuilding/onTurnEnd`,
            })
          }
        }
      }
    }

    if (isRecord(stage.gates)) {
      for (const [name, gate] of Object.entries(stage.gates)) {
        if (!isRecord(gate)) continue
        gates.push({
          name,
          gate,
          ext: isRecord(gate[EXT]) ? gate[EXT] : {},
          stageExt: ext,
          where: `${where}/gates/${name}`,
        })
      }
    }

    for (const [at, edge] of edgesOf(stage.to).entries()) {
      const taken = isRecord(edge[EXT]) ? edge[EXT] : null
      if (!taken || typeof taken.gate !== "string") continue
      const stageGates: Record<string, unknown> = isRecord(stage.gates) ? stage.gates : {}
      const gateRaw = stageGates[taken.gate]
      const gate: Record<string, unknown> | null = isRecord(gateRaw) ? gateRaw : null
      if (!gate) {
        addDiag(out, "ql.edge-gate", `${where}/to/${at}`, `${taken.gate} is no gate of this stage`)
      } else {
        const gateExt = isRecord(gate[EXT]) ? gate[EXT] : null
        if (taken.fact === "gate.skipped" && gateExt?.skipWhen === undefined) {
          addDiag(out, "ql.edge-gate", `${where}/to/${at}`, `${taken.gate} cannot be skipped`)
        }
      }
    }
  }

  for (const surface of ["plan", "build", "verify"] as const) {
    if (counts[surface] > 1) {
      addDiag(out, "ql.surface-count", "factory.yaml#/blueprint", `at most one ${surface} stage`)
    }
  }
  if (writers.size > 1) {
    addDiag(
      out,
      "ql.single-writer",
      "factory.yaml#/blueprint",
      `only one worker may write to the candidate, found ${[...writers].join(", ")}`,
    )
  }
  for (const worker of writers) {
    const wFm = model.workers[worker]?.frontmatter
    const wExt = wFm && isRecord(wFm[EXT]) ? wFm[EXT] : null
    if (wExt?.readOnly === true) {
      addDiag(
        out,
        "ql.single-writer",
        `workers/${worker}/worker.md`,
        "a read-only worker cannot write",
      )
    }
  }

  const finals = gates.filter((entry) => entry.ext.final === true)
  if (kind !== "automation") {
    if (finals.length !== 1) {
      addDiag(
        out,
        "ql.final-gate",
        "factory.yaml#/blueprint",
        `a ${kind} factory has exactly one final approval, found ${finals.length}`,
      )
    }
    for (const entry of finals) {
      // A review builds nothing, so it has no Verify: its final approval is the last stage's own.
      if (entry.stageExt.surface !== "verify" && kind !== "review") {
        addDiag(out, "ql.final-gate", entry.where, "the final approval sits on the verify surface")
      }
      if (entry.gate.when !== undefined) {
        addDiag(
          out,
          "ql.final-gate",
          entry.where,
          "the final approval always opens: it takes no `when`",
        )
      }
    }
  }

  for (const entry of gates) {
    if (isRecord(entry.ext.skipWhen)) expects(entry.ext.skipWhen, null, entry.where)
  }

  const actions = gates
    .filter((entry) => entry.ext.kind === "publish")
    .map((entry) => String(entry.ext.action ?? ""))
  if (actions.some((a) => a.startsWith("pr.")) && !prObj) {
    addDiag(
      out,
      "ql.publish-gate",
      `factory.yaml#/${EXT}`,
      "a pull request action needs the pr block",
    )
  }
  if (actions.includes("pr.merge-own") && prObj?.merge !== "own-on-request") {
    addDiag(
      out,
      "ql.merge",
      `factory.yaml#/${EXT}/pr`,
      "a merge gate needs pr.merge: own-on-request",
    )
  }
  const prCreate = prObj && isRecord(prObj.create) ? prObj.create : null
  if (prCreate && typeof prCreate.gate === "string") {
    const gate = gates.find((entry) => entry.name === prCreate.gate)
    if (gate?.ext.kind !== "publish" || gate.ext.action !== "pr.create") {
      addDiag(
        out,
        "ql.publish-gate",
        `factory.yaml#/${EXT}/pr/create`,
        `${prCreate.gate} is no publish gate with action pr.create`,
      )
    }
  }

  if (kind === "automation") {
    const triggersPolicy = isRecord(root.triggers) ? root.triggers : null
    if (triggersPolicy && Array.isArray(triggersPolicy.from) && triggersPolicy.from.length > 0) {
      addDiag(
        out,
        "ql.automation",
        `factory.yaml#/${EXT}/triggers`,
        "an automation factory is not started by hand",
      )
    }
    if (Object.keys(model.automations).length === 0) {
      addDiag(out, "ql.automation", "automations/", "an automation factory needs an automation")
    }
    for (const [name, automation] of Object.entries(model.automations)) {
      const aExt =
        automation.frontmatter && isRecord(automation.frontmatter[EXT])
          ? automation.frontmatter[EXT]
          : {}
      const granted = Array.isArray(aExt.grants) ? aExt.grants.map(String) : []
      for (const action of actions) {
        if (!granted.includes(action)) {
          addDiag(
            out,
            "ql.automation-grants",
            `automations/${name}/automation.md`,
            `${action} is asked for by a gate and missing from grants`,
          )
        }
      }
    }
  }

  // Plan section edits applied in order + component section ref collection.
  const downstream =
    counts.verify > 0 ||
    stageList.some(({ stage }) => {
      const sExt = isRecord(stage[EXT]) ? stage[EXT] : null
      return sExt?.surface === "checks" || sExt?.surface === "reviews"
    })
  for (const { stage, path } of stageList) {
    const ext = isRecord(stage[EXT]) ? stage[EXT] : {}
    const promptFile =
      isRecord(stage.prompt) && typeof stage.prompt.file === "string" ? stage.prompt.file : null
    const promptDoc = promptFile ? model.prompts[promptFile] : undefined
    const promptExt =
      promptDoc?.frontmatter && isRecord(promptDoc.frontmatter[EXT])
        ? promptDoc.frontmatter[EXT]
        : null
    const edits = promptExt?.sections ?? ext.sections
    if (!Array.isArray(edits) || ext.page !== undefined) continue
    const where = promptExt?.sections && promptFile ? promptFile : `factory.yaml#${path}`
    // The resolver the Plan page uses judges every edit, so validation refuses what it would drop.
    const parsed: PlanSectionEdit[] = []
    const rawIndex: number[] = []
    for (const [at, edit] of edits.entries()) {
      const one = parseSectionEdits([edit])?.[0]
      if (!one) continue
      parsed.push(one)
      rawIndex.push(at)
      if (one.op === "component") {
        componentSites.push({
          ref: one.component,
          expectedKinds: ["plan-block"],
          where: `${where} edit ${at + 1}`,
        })
      }
    }
    for (const problem of planEditProblems(parsed, downstream)) {
      const at = rawIndex[problem.index] ?? problem.index
      addDiag(out, "ql.sections", `${where} edit ${at + 1}`, problem.message)
    }
  }

  // Enrich cross-file diagnostics with CST line/column spans and actionable rule hints.
  for (let i = startDiagIdx; i < out.length; i++) {
    const d = out[i]
    if (!d) continue
    if (d.line === undefined) {
      const pos = resolveDiagPosition(model, d.file)
      if (pos.line !== undefined) d.line = pos.line
      if (pos.column !== undefined && d.column === undefined) d.column = pos.column
    }
    if (!d.hint && Object.hasOwn(RULE_FIX_HINTS, d.code)) {
      d.hint = RULE_FIX_HINTS[d.code]
    }
  }

  return { componentSites }
}
