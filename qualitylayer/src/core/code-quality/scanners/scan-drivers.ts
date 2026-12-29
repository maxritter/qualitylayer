// Scanner CLI driver definitions, output parsers, and human-readable scan summaries.

import { createHash } from "node:crypto"
import { lstatSync } from "node:fs"
import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import type { Ctx } from "../../../ctx.ts"
import { quotedBlock } from "../../quoted.ts"
import { diagnostic, parseSarif } from "../engine.ts"
import { toolHome } from "../setup.ts"
import type { QualityFinding } from "../types.ts"
import { didNotRun, foundWords } from "./not-run.ts"
import rules from "./rules.yml" with { type: "text" }
import type { Missed, ScanFinding, ScanKind, ScanResult } from "./scan.ts"

export const MAX_FILE_BYTES = 2 * 1024 * 1024

/** A path operand no scanner can read as an option: `./` before every repository-relative path. */
const operand = (path: string) => `./${path}`

const findingId = (f: Omit<ScanFinding, "id">) =>
  createHash("sha256")
    .update(JSON.stringify([f.rule, f.path, f.line, f.message]))
    .digest("hex")
    .slice(0, 24)

export type Driver = {
  argv: (binary: string, files: string[], extra: { rulesPath: string; local: boolean }) => string[]
  /** Exit codes that mean the scan ran (with or without findings). */
  ran: (code: number | null) => boolean
  read: (
    stdout: string,
    stderr: string,
    root: string,
  ) => { findings: ScanFinding[]; notChecked: { path?: string; reason: string }[] }
  /** Each file in its own run (OSV reads lockfiles one by one), or in batches. */
  batch: boolean
}

const fromSarif = (stdout: string, root: string): ScanFinding[] => {
  const found: QualityFinding[] = []
  parseSarif(stdout, root, found)
  return found.map(({ rule, message, path, line, endLine }) => {
    const f = { rule, message: message.slice(0, 300), path, line, endLine }
    return { ...f, id: findingId(f) }
  })
}

type OpengrepReport = {
  results?: {
    check_id?: string
    path?: string
    start?: { line?: number }
    end?: { line?: number }
    extra?: { message?: string }
  }[]
  errors?: {
    type?: unknown
    level?: string
    message?: string
    path?: string
    rule_id?: string
  }[]
}

function readOpengrep(stdout: string): { findings: ScanFinding[]; notChecked: Missed[] } {
  const report = JSON.parse(stdout) as OpengrepReport
  const findings = (report.results ?? []).map((r) => {
    const f = {
      rule: (r.check_id ?? "").replace(/^.*?(ql\.)/, "$1"),
      message: diagnostic(r.extra?.message ?? "").slice(0, 300),
      path: (r.path ?? "").replace(/^\.\//, ""),
      line: r.start?.line ?? 1,
      endLine: r.end?.line ?? r.start?.line ?? 1,
    }
    return { ...f, id: findingId(f) }
  })
  const notChecked: Missed[] = []
  for (const error of report.errors ?? []) {
    const spans = Array.isArray(error.type)
      ? (error.type[1] as { path?: string }[] | undefined)
      : undefined
    const path = error.path ?? spans?.[0]?.path
    if (error.rule_id !== undefined) throw new Error(`rule ${error.rule_id} did not load`)
    if (path !== undefined) notChecked.push({ path, reason: "OpenGrep could not parse all of it" })
  }
  return { findings, notChecked }
}

export const DRIVERS: Readonly<Record<ScanKind, Driver>> = {
  secrets: {
    argv: (bin, files) => [
      bin,
      "dir",
      ...files.map(operand),
      "--no-banner",
      "--no-color",
      "--redact",
      "--exit-code",
      "0",
      "-l",
      "error",
      "--max-target-megabytes",
      "2",
      "-f",
      "sarif",
      "-r",
      "-",
    ],
    ran: (code) => code === 0,
    read: (stdout, _stderr, root) => ({ findings: fromSarif(stdout, root), notChecked: [] }),
    batch: true,
  },
  dependencies: {
    // No build scripts (call analysis off) and no transitive resolution: only the lockfile's own pins.
    argv: (bin, files, { local }) => [
      bin,
      "scan",
      "source",
      ...files.flatMap((file) => ["-L", operand(file)]),
      "--format",
      "sarif",
      "--no-call-analysis=all",
      "--no-resolve",
      "--verbosity",
      "error",
      ...(local ? ["--offline-vulnerabilities", "--download-offline-databases"] : []),
    ],
    ran: (code) => code === 0 || code === 1,
    read: (stdout, _stderr, root) => ({ findings: fromSarif(stdout, root), notChecked: [] }),
    batch: true,
  },
  workflows: {
    argv: (bin, files) => [
      bin,
      "--offline",
      "--no-progress",
      "--no-exit-codes",
      "--format",
      "sarif",
      ...files.map(operand),
    ],
    ran: (code) => code === 0,
    read: (stdout, stderr, root) => ({
      findings: fromSarif(stdout, root),
      // zizmor skips a workflow GitHub's schema rejects with a warning only: that file is not checked.
      notChecked: [...stderr.matchAll(/failed to (?:validate|load) file:\/\/(\S+?) as/g)].map(
        (m) => ({
          path: (m[1] ?? "").replace(/^\.\//, ""),
          reason: "does not match GitHub's workflow schema",
        }),
      ),
    }),
    batch: true,
  },
  code: {
    argv: (bin, files, { rulesPath }) => [
      bin,
      "scan",
      "--taint-intrafile",
      "--config",
      rulesPath,
      "--json",
      "--quiet",
      "-j",
      "2",
      "--timeout",
      "10",
      "--max-target-bytes",
      String(MAX_FILE_BYTES),
      ...files.map(operand),
    ],
    ran: (code) => code === 0 || code === 1,
    read: (stdout) => readOpengrep(stdout),
    batch: true,
  },
}

export async function rulesFile(ctx: Ctx): Promise<string> {
  const digest = createHash("sha256").update(rules).digest("hex").slice(0, 16)
  const dir = join(toolHome(ctx), "tools", "opengrep", "state")
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const path = join(dir, `rules-${digest}.yml`)
  if (!lstatSync(path, { throwIfNoEntry: false })?.isFile())
    await writeFile(path, rules, { mode: 0o600 })
  return path
}

/** What a scan with nothing to read did not find changed. */
const NOTHING_CHANGED: Readonly<Record<ScanKind, string>> = {
  secrets: "file",
  dependencies: "lockfile",
  workflows: "GitHub workflow",
  code: "JavaScript, TypeScript or Python",
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** The first file a scan could not read, with why: `(a.ts: OpenGrep could not parse all of it)`. */
function firstMissed(notChecked: readonly Missed[]): string {
  const first = notChecked[0]
  if (first === undefined) return ""
  const where = first.path ? `${first.path}: ` : ""
  return ` · ${notChecked.length} not checked (${where}${first.reason})`
}

/** One line per scan for `## Checks` and the CLI: what ran, on how much, and what it found. */
export function scanLine(result: ScanResult): string {
  const head = `${result.name} ${result.version} · ${result.kind}`
  if (result.state === "off") return `${head} · off in Settings`
  if (result.state === "not_needed")
    return `${head} · not needed · no changed ${NOTHING_CHANGED[result.kind]}`
  if (didNotRun(result)) return `${head} · not run: ${result.notChecked[0]?.reason ?? "unknown"}`
  return `${head} · ${count(result.scanned, "file", "files")} · ${foundWords([result])}${firstMissed(result.notChecked)}`
}

/** At most this many findings reach the Security review's brief; the record keeps the rest. */
const BRIEF_FINDINGS = 40
/** And of the older ones, which its scan line counts. */
const BRIEF_BEFORE = 10

const candidate = ({ kind }: ScanResult, { path, line, rule, message }: ScanFinding) =>
  `- ${kind} · ${path}:${line} · ${rule} · ${message}`

function formatResultFindings(result: ScanResult): string[] {
  if (result.kind !== "dependencies") return result.findings.map((f) => candidate(result, f))
  return [...new Set(result.findings.map((f) => f.path))].map((path) => {
    const atPath = result.findings.filter((f) => f.path === path)
    const rulesList = atPath
      .slice(0, 6)
      .map((f) => f.rule)
      .join(", ")
    return `- dependencies · ${path} · ${atPath.length} advisories (${rulesList})`
  })
}

/**
 * The scans as the Security review's first candidates: one line per scan, then the findings to confirm
 * or drop. Dependency advisories are grouped per lockfile so one old package does not fill the brief.
 */
export function scanBrief(
  scans: { results: readonly ScanResult[] } | null,
  max = Number.POSITIVE_INFINITY,
): string {
  if (scans === null) return "**Security scans:** none recorded; read the change without them."
  const lines = scans.results.map((result) => `- ${scanLine(result)}`)
  const findings = scans.results.flatMap(formatResultFindings)
  const shown = findings.slice(0, BRIEF_FINDINGS)
  const tail =
    findings.length > shown.length
      ? [
          `- … ${findings.length - shown.length} more in \`qualitylayer quality scan --since <base>\``,
        ]
      : []
  const old = scans.results.flatMap((result) =>
    (result.before ?? []).map((f) => candidate(result, f)),
  )
  const said = [
    ...lines,
    ...(shown.length ? ["", "Candidates:", ...shown, ...tail] : []),
    ...(old.length
      ? ["", "There before this change, for information:", ...old.slice(0, BRIEF_BEFORE)]
      : []),
  ].join("\n")
  return [
    `**Security scans** (QualityLayer ran them on this change; each finding is a candidate, not a verdict).${shown.length ? " Confirm each candidate with Reach, Impact and Defenses, or drop it with a reason." : ""}`,
    quotedBlock(said.slice(0, max)),
  ].join("\n")
}
