import { basename, extname, resolve } from "node:path"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import type { RepoRef } from "../paths.ts"
import type { Lineage } from "../share/types.ts"
import {
  HTML_LIMIT,
  type HTML_ORIGINAL,
  KEPT_HTML_LIMIT,
  packPlanPage,
  planArtifact,
  tooLarge,
} from "./adoption-page.ts"

const refused = (message: string) => err({ code: "bad_args", message })
/** The person's plan, kept byte for byte beside the task's documents. */
export const ORIGINAL_FILE = "original-plan.md"
/** The name a plan pasted into the App's New task travels under, among the launch's files. */
export const PASTED_PLAN_FILE = "pasted-plan.md"
/** A plan is a document, not a data dump: larger sources are refused rather than truncated. */
export const ORIGINAL_MAX_BYTES = 512 * 1024
const TEXT_EXTENSIONS = new Set([".md", ".markdown", ".txt", ".html"])
export const isHtml = (name?: string) => name?.toLowerCase().endsWith(".html") === true
export const limitFor = (name?: string) => (isHtml(name) ? HTML_LIMIT : ORIGINAL_MAX_BYTES)
export const keptLimitFor = (name?: string) => (isHtml(name) ? KEPT_HTML_LIMIT : ORIGINAL_MAX_BYTES)
export type OriginalFile = typeof ORIGINAL_FILE | typeof HTML_ORIGINAL

export type OriginalSource =
  /**
   * A Markdown or text file on this computer; its bytes are kept, its folder is not recorded.
   * `foreign`: it is known to be someone else's.
   */
  | { kind: "file"; path: string; uploaded?: boolean; foreign?: true }
  | { kind: "artifact"; name: string }
  /** Text handed over directly (stdin, a pasted plan): kept exactly as submitted. */
  | { kind: "pasted"; bytes: Uint8Array }
  | SharedOriginal

/** A plan someone else shared: its page or its text, and what came with it, from a checked bundle. */
export type SharedOriginal = {
  kind: "shared"
  bytes: Uint8Array
  name: OriginalFile
  /** Kept under `original/`, by their path there. */
  documents: { path: string; text: string }[]
  lineage: Lineage
}

/** Byte signatures of files that are not a plan's text: PDF, PNG, JPEG, GIF, ZIP (docx, xlsx…). */
const BINARY_MAGIC: [string, number[]][] = [
  ["a PDF", [0x25, 0x50, 0x44, 0x46]],
  ["a PNG image", [0x89, 0x50, 0x4e, 0x47]],
  ["a JPEG image", [0xff, 0xd8, 0xff]],
  ["a GIF image", [0x47, 0x49, 0x46, 0x38]],
  ["a ZIP archive or Office document", [0x50, 0x4b, 0x03, 0x04]],
]

function checkOriginalBytes(bytes: Uint8Array, name: string | undefined, limit: number) {
  if (name !== undefined && !TEXT_EXTENSIONS.has(extname(name).toLowerCase()))
    return `${basename(name)} is not a plan file. Give an artifact name, a .html, .md, .markdown or .txt file, or pipe its text with --from-plan -.`
  if (bytes.length > limit)
    return isHtml(name)
      ? tooLarge
      : `The plan is ${Math.ceil(bytes.length / 1024)} KB; an original plan can be at most ${ORIGINAL_MAX_BYTES / 1024} KB.`
  const binary = BINARY_MAGIC.find(([, magic]) => magic.every((byte, i) => bytes[i] === byte))
  if (binary)
    return `The plan is ${binary[0]}, not Markdown or text. Attach it as context and give the plan's text instead.`
  if (bytes.includes(0)) return "The plan holds binary data. Give it as Markdown or plain text."
  return null
}

/**
 * Whether bytes can be an original plan: one UTF-8 HTML, Markdown or text document, not empty, within the
 * size bound. A PDF, an image or any binary file is refused; it can travel as context, never as the
 * plan. Returns the text exactly as the bytes hold it (a BOM and CRLF line ends included).
 */
export function checkOriginal(
  bytes: Uint8Array,
  name?: string,
  limit = limitFor(name),
): Result<string> {
  const byteIssue = checkOriginalBytes(bytes, name, limit)
  if (byteIssue !== null) return refused(byteIssue)
  let text: string
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return refused("The plan is not valid UTF-8 text. Save it as UTF-8 and try again.")
  }
  return text.replace(/^﻿/, "").trim() === "" ? refused("The plan is empty.") : ok(text)
}

export async function readOriginalBytes(ctx: Ctx, path: string, limit: number) {
  if (ctx.fs.readRegularFile) return ctx.fs.readRegularFile(path, limit)
  if (ctx.fs.readBytes) return ctx.fs.readBytes(path)
  return new TextEncoder().encode(await ctx.fs.readFile(path))
}

/** `foreign`: someone else shared the page this comes from. */
type PlanFile = { bytes: Uint8Array; name?: string; foreign?: true }
const decoded = (bytes: Uint8Array) => new TextDecoder().decode(bytes)
type DiskSource = Exclude<OriginalSource, { kind: "pasted" | "shared" }>

async function sourcePath(ctx: Ctx, repo: RepoRef, source: DiskSource): Promise<Result<string>> {
  if (source.kind === "file") {
    const path = resolve(ctx.env.cwd(), source.path)
    if (await ctx.fs.exists(path)) return ok(path)
    if (source.uploaded || !/^[a-z0-9][a-z0-9-]*\/[A-Za-z0-9_.-]+\.html$/.test(source.path))
      return refused(`No plan file at ${path}.`)
  }
  const found = await planArtifact(
    ctx,
    repo,
    source.kind === "artifact" ? source.name : source.path,
  )
  if (!found.ok) return found
  const { safeArtifactPath } = await import("../artifact/workspace.ts")
  await safeArtifactPath(ctx, repo.root, found.data.path)
  return ok(found.data.path)
}

async function isSomeoneElses(ctx: Ctx, path: string, source: DiskSource, text: string) {
  if (source.kind === "file" && source.foreign) return true
  const { isMarkedAsShared, isReceivedAt } = await import("../share/received.ts")
  return isMarkedAsShared(text) || (await isReceivedAt(ctx, path))
}

async function fromDisk(ctx: Ctx, path: string, source: DiskSource): Promise<Result<PlanFile>> {
  const name = basename(path)
  const bytes = await readOriginalBytes(ctx, path, limitFor(name) + 1)
  const foreign = isHtml(name) && (await isSomeoneElses(ctx, path, source, decoded(bytes)))
  const theirs = foreign ? { foreign } : {}
  if (!isHtml(name) || (source.kind === "file" && source.uploaded))
    return ok({ bytes, name, ...theirs })
  const checked = checkOriginal(bytes, name)
  if (!checked.ok) return checked
  const packed = await packPlanPage(ctx, path, checked.data)
  if (!packed.ok) return packed
  const title =
    source.kind === "artifact"
      ? `${source.name.replace(/\.html$/, "").replace("/", "-")}.html`
      : name
  return ok({ name: title, bytes: new TextEncoder().encode(packed.data), ...theirs })
}

/** Resolve the page before a task or worktree is created. Uploads cannot read sibling files. */
export async function planInput(
  ctx: Ctx,
  repo: RepoRef,
  source: OriginalSource,
): Promise<Result<PlanFile>> {
  if (source.kind === "pasted") return ok({ bytes: source.bytes })
  if (source.kind === "shared") return ok({ bytes: source.bytes, name: source.name })
  try {
    const path = await sourcePath(ctx, repo, source)
    return path.ok ? await fromDisk(ctx, path.data, source) : path
  } catch (cause) {
    if (
      cause instanceof Error &&
      cause.message.includes("oversized") &&
      (source.kind === "artifact" || isHtml(source.path))
    )
      return refused(tooLarge)
    return refused(
      `The plan file could not be read as a regular file: ${cause instanceof Error ? cause.message : String(cause)}`,
    )
  }
}

/** How a request names the original it starts from. */
export const originalNamed = (file: string, digest: string): string =>
  `${file} (sha256 ${digest.slice(0, 12)})`

/** The task's request: the plan it starts from, then what the person wrote beside it. */
export const startingRequest = (plan: string, file: string, digest: string, words = ""): string =>
  `Implement the ${plan} in ${originalNamed(file, digest)}.\n\n${words.trim()}`.trim()
