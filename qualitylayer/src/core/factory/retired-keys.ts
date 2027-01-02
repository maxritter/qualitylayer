// Until version 17: keys a factory saved by 16.2 or before may hold. Nothing ever read most of them, so
// they are taken out before the file is checked, and one line names them. A few promised a limit that
// QualityLayer cannot hold: a new save is refused until they are gone, and a saved factory still starts.

import type { FactoryDiagnostic } from "../../factory-contracts.ts"
import { EXT, type Fields } from "./document-values.ts"
import { isRecord, recordOrEmpty } from "./plain-record.ts"
import type { ParsedYamlDocument } from "./yaml-cst.ts"
import { yamlPositionAt } from "./yaml-position.ts"

type Path = readonly (string | number)[]
export type DefinitionFile = "factory" | "worker" | "automation" | "runner"

const paths = (text: string): Path[] =>
  text
    .trim()
    .split(/\s+/)
    .map((path) => path.replaceAll("ql:", `${EXT}/`).split("/"))

const UNREAD: Record<DefinitionFile, readonly Path[]> = {
  factory: paths(`
    ql:workspace ql:jira ql:artifacts ql:category ql:permissions/unattendedMax
    ql:pr/media ql:pr/requires ql:pr/autoMerge ql:pr/watch/wake
    ql:pr/text/skill ql:pr/text/checksSummary ql:pr/text/visuals
    ql:triggers/from ql:triggers/localActivation ql:triggers/escalations
    ql:checks/suites/*/steps/*/cleanup ql:checks/suites/*/steps/*/localTools
    ql:reviews/*/isolation ql:reviews/*/timeout ql:reviews/*/with
    blueprint/stages/*/ql:uses blueprint/stages/*/ql:questions blueprint/stages/*/ql:artifacts
    blueprint/stages/*/ql:concurrency blueprint/stages/*/ql:whileBuilding`),
  // `permission` came with the two pull request reports 16.2 offered to copy.
  worker: paths("ql:smallChangeRole ql:subagentRole ql:permission"),
  automation: paths("ql:escalations"),
  runner: paths("ql:permission"),
}

/** What reads like a limit on the agent, and holds nothing. */
const UNPROTECTED: Record<DefinitionFile, readonly Path[]> = {
  factory: paths("networkPolicy hooks ql:permissions/max"),
  worker: paths("networkPolicy hooks"),
  automation: [],
  runner: [],
}

const childOf = (holder: unknown, key: string | number): unknown =>
  isRecord(holder) || Array.isArray(holder) ? (holder as Fields)[key] : undefined

/** What stands at a path. */
const valueAt = (doc: unknown, path: Path): unknown =>
  path.reduce<unknown>((holder, key) => childOf(holder, key), doc)

/** Every place a path names in the document, `*` standing for each key or entry there. */
function places(value: unknown, [key, ...rest]: Path, at: Path = []): Path[] {
  if (key === undefined) return value === undefined ? [] : [at]
  const keys =
    key === "*" ? Object.keys(isRecord(value) || Array.isArray(value) ? value : {}) : [key]
  return keys.flatMap((each) => places(childOf(value, each), rest, [...at, each]))
}

/** Takes a key out, and each block around it that is empty without it. */
function takeOut(doc: Fields, path: Path): void {
  const key = path.at(-1)
  const holder = valueAt(doc, path.slice(0, -1))
  if (key === undefined || !isRecord(holder)) return
  delete holder[key]
  if (path.length > 2 && Object.keys(holder).length === 0) takeOut(doc, path.slice(0, -1))
}

/** `pr.requires`, `plan.questions`: a key as a person looks for it in the file. */
const wordsOf = (path: Path): string =>
  path
    .filter(
      (part, at) => part !== EXT && !(at < 2 && ["blueprint", "stages"].includes(String(part))),
    )
    .join(".")

/** The ways a 16.2 file wrote what has one value now: a choice was an ordinary approval, a handback a question. */
function renameValues(doc: Fields): Path[] {
  const gates = places(doc, paths("blueprint/stages/*/gates/*/ql:kind")[0] ?? [])
  const blocked = places(doc, paths("blueprint/stages/*/ql:loop/onBlocked")[0] ?? [])
  const lanes = places(doc, paths("blueprint/stages/*/ql:parallel")[0] ?? [])
  const found: Path[] = []
  const at = (path: Path) => valueAt(doc, path)
  for (const path of gates) {
    if (at(path) !== "choice") continue
    ;(at(path.slice(0, -1)) as Fields).kind = "approve"
    found.push(path)
  }
  const isHandback = (path: Path) => at(path) === "handback"
  // `true` handed out nothing; on a reviews stage that is a stage without work, which is refused.
  const isNoList = (path: Path) =>
    !Array.isArray(at(path)) &&
    typeof at(path) === "boolean" &&
    childOf(at(path.slice(0, -1)), "surface") !== "reviews"
  for (const path of [...blocked.filter(isHandback), ...lanes.filter(isNoList)]) {
    takeOut(doc, path)
    found.push(path)
  }
  return found
}

/** Commands that name `{tool:x}`: the shell got the token as it stands. */
function toolTokens(doc: Fields): Path[] {
  const written = paths(
    "ql:checks/suites/*/steps/*/run ql:commands/* blueprint/stages/*/ql:checks/*/run",
  )
  return written
    .flatMap((each) => places(doc, each))
    .filter((path) => /\{tool:[\w-]+\}/.test(String(valueAt(doc, path))))
}

/** Reads the document as if the retired keys were never written, and says so in one line each. */
export function withoutRetiredKeys(
  doc: Fields,
  kind: DefinitionFile,
  report?: {
    file: string
    parsed: ParsedYamlDocument | null
    /** The factory was saved before: what it promises and cannot hold does not keep it from starting. */
    saved: boolean
    out: FactoryDiagnostic[]
  },
): Fields {
  const clean = structuredClone(doc)
  const unread = UNREAD[kind].flatMap((path) => places(clean, path))
  const unprotected = UNPROTECTED[kind].flatMap((path) => places(clean, path))
  const tools = kind === "factory" ? toolTokens(clean) : []
  for (const path of [...unread, ...unprotected]) takeOut(clean, path)
  const renamed = kind === "factory" ? renameValues(clean) : []
  if (!report) return clean
  const { file, parsed, saved, out } = report
  const lineOf = (path: Path) => yamlPositionAt(parsed, path)?.line ?? 1
  const gone = [...unread, ...renamed]
  if (gone[0])
    out.push({
      severity: "warning",
      code: "ql.unread-key",
      message: `Nothing reads ${[...new Set(gone.map(wordsOf))].join(", ")}.`,
      file,
      line: Math.min(...gone.map(lineOf)),
      hint: "Take it out; the factory works the same without it.",
    })
  for (const path of [...unprotected, ...tools])
    out.push({
      severity: saved ? "warning" : "error",
      code: "ql.no-protection",
      message: tools.includes(path)
        ? `${wordsOf(path)}: {tool:…} is not replaced, so this check never runs.`
        : `${wordsOf(path)} limits nothing: QualityLayer cannot enforce it.`,
      file,
      line: lineOf(path),
      hint: tools.includes(path)
        ? "Write the program itself, such as `semgrep`."
        : "Take it out. What an agent may do is set in its own permission settings.",
    })
  return clean
}

/** The same for a stage component's stage.yaml, which holds one stage. */
export function stageWithoutRetired(stage: Fields): Fields {
  const { blueprint } = withoutRetiredKeys({ blueprint: { stages: { stage } } }, "factory")
  return recordOrEmpty(recordOrEmpty(recordOrEmpty(blueprint).stages).stage)
}

/** The lines a start passes on: what a saved factory promises and nobody holds. */
export const unprotectedLines = (diagnostics: readonly FactoryDiagnostic[]): string[] =>
  diagnostics
    .filter(({ code }) => code === "ql.no-protection")
    .map(({ file, line, message }) => `${file}, line ${line ?? 1}: ${message}`)
