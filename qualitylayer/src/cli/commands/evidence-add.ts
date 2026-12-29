// `qualitylayer evidence add`: a picture or an output of the agent's own run, copied into the task.

import { resolve } from "node:path"
import { buildRevision } from "../../core/gate/revision.ts"
import { EVIDENCE_RUNS_KEPT, SCREEN_MAX_BYTES } from "../../core/home-caps.ts"
import {
  type EvidenceSource,
  isAcceptanceStep,
  isEvidenceMode,
  isRunId,
  safeScreenKey,
} from "../../core/review/screen-evidence.ts"
import {
  checkedScreenPng,
  recordEvidence,
  recordScreen,
  screenSurfaces,
} from "../../core/review/screens.ts"
import { imageSize } from "../../core/review/screens-png.ts"
import type { Task } from "../../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { parseArgs, requireTask } from "./shared.ts"

export const ADD_USAGE = `usage: qualitylayer evidence add --run <id> --mode scripted|real-session [--step A<n>] [--screen <key> [--theme light|dark]] <file>   (a PNG picture or a text output of that run; a task keeps its ${EVIDENCE_RUNS_KEPT} latest runs and the run that passed, so keep one run's pictures under one --run name; a run has one mode; --screen names the screen a picture shows, so it stands beside its planned drawing)`

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

/** An option the command does not know, by its name: the reply says which one it was. */
export function unknownEvidenceOption(
  flags: Record<string, string | true>,
  known: readonly string[],
  usage: string,
): string | null {
  const unknown = Object.keys(flags).filter((name) => !known.includes(name))
  if (unknown.length === 0) return null
  return `Unknown evidence option ${unknown.map((name) => `--${name.split("=")[0]}`).join(", ")}. ${usage}`
}

/** Where a record came from: the run, the acceptance step it shows, and how the run happened. */
export function evidenceSource(flags: Record<string, string | true>): EvidenceSource | string {
  const { run, step, mode } = flags
  if (typeof run !== "string" || !isRunId(run))
    return "--run needs the run's name: letters, digits, . _ - (at most 64)"
  if (!isEvidenceMode(mode)) return "--mode needs scripted or real-session: how this run happened"
  if (step === undefined) return { run, mode }
  const named = typeof step === "string" ? step.toUpperCase() : ""
  if (!isAcceptanceStep(named)) return "--step names an acceptance step of the Plan: A1, A2, …"
  return { run, step: named, mode }
}

async function checkEvidencePath(
  ctx: Ctx,
  file: string,
  fullPath: string,
  limitMb: number,
): Promise<string | null> {
  const entry = await ctx.fs.lstat?.(fullPath)
  if (entry === null) return `${file} does not exist`
  if (entry !== undefined && entry.kind !== "file")
    return `${file} is not a regular file (links and folders are not accepted as evidence)`
  const meta = await ctx.fs.stat?.(fullPath)
  if (meta && meta.size > SCREEN_MAX_BYTES) {
    const actualMb = (meta.size / (1024 * 1024)).toFixed(1)
    return `${file} is ${actualMb} MB, over the ${limitMb} MB evidence limit. Crop or lower the screenshot scale, or save a shorter command-output excerpt, then run qualitylayer evidence add again.`
  }
  return null
}

/** Read a local regular evidence file within `SCREEN_MAX_BYTES`, naming the failure clearly. */
async function readEvidenceFile(ctx: Ctx, file: string): Promise<Result<Uint8Array>> {
  const bad = (message: string) => err({ code: "bad_args" as const, message })
  if (!ctx.fs.readRegularFile) return bad("Reading a file is not available here")
  const fullPath = resolve(ctx.env.cwd(), file)
  const limitMb = SCREEN_MAX_BYTES / 1024 / 1024
  const problem = await checkEvidencePath(ctx, file, fullPath, limitMb)
  if (problem !== null) return bad(problem)
  try {
    return ok(await ctx.fs.readRegularFile(fullPath, SCREEN_MAX_BYTES))
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : ""
    return bad(
      /too large|exceed|limit|size/i.test(detail)
        ? `${file} exceeds the ${limitMb} MB evidence limit. Crop or lower the screenshot scale, or save a shorter command-output excerpt, then run qualitylayer evidence add again.`
        : `${file} could not be read (check the file path and permissions)`,
    )
  }
}

type AddArgs = {
  file: string
  from: EvidenceSource
  screen?: { key: string; theme: "light" | "dark" }
}

const ADD_OPTIONS = ["run", "step", "mode", "screen", "theme"]

/** The screen a picture shows; a string says what is wrong with the options. */
function shownScreen(flags: Record<string, string | true>): AddArgs["screen"] | string {
  const { screen, theme = "light" } = flags
  if (screen === undefined)
    return flags.theme === undefined ? undefined : "--theme says how a --screen was shown"
  if (typeof screen !== "string" || !safeScreenKey(screen))
    return "--screen names a screen as `evidence shot` does: page#section, or its name in letters, digits and dashes"
  return theme === "light" || theme === "dark"
    ? { key: screen, theme }
    : "--theme must be light or dark"
}

function parseAddArgs(args: string[]): Result<AddArgs> {
  const { positional, flags } = parseArgs(args, ADD_OPTIONS)
  const bad = (message: string) => err({ code: "bad_args" as const, message })
  const [, file] = positional
  // Named before the usage: an option that is not known leaves its value among the words.
  const unknown = unknownEvidenceOption(flags, ADD_OPTIONS, ADD_USAGE)
  if (unknown !== null) return bad(unknown)
  if (!file || positional.length !== 2) return bad(ADD_USAGE)
  const from = evidenceSource(flags)
  if (typeof from === "string") return bad(from)
  const screen = shownScreen(flags)
  if (typeof screen === "string") return bad(screen)
  return ok({ file, from, ...(screen ? { screen } : {}) })
}

/** A picture of a screen the agent took itself, kept like one `evidence shot` takes. */
async function recordOwnScreen(
  ctx: Ctx,
  task: Task,
  { from, screen }: AddArgs & { screen: NonNullable<AddArgs["screen"]> },
  png: Uint8Array,
) {
  const planned = (await screenSurfaces(ctx, task)).find((each) => each.key === screen.key)
  checkedScreenPng(png)
  const { imageWidth, imageHeight } = imageSize(png)
  // A record holds the window it was taken in; of a picture brought here only its own size is known.
  const inWindow = (size: number) => Math.min(8000, Math.max(240, size))
  return recordScreen(
    ctx,
    task,
    {
      ...from,
      ...screen,
      url: "",
      width: inWindow(imageWidth),
      height: inWindow(imageHeight),
      outcome: "captured",
      artifactDigest: planned?.artifactDigest ?? "",
      buildRevision: await buildRevision(ctx, task),
    },
    png,
  )
}

/** Records the file's bytes: beside its planned drawing when a screen is named, else on its own. */
async function recordAdded(ctx: Ctx, task: Task, added: AddArgs, bytes: Uint8Array) {
  const kind = PNG_MAGIC.every((byte, i) => bytes[i] === byte) ? "picture" : "output"
  const { screen, from, file } = added
  if (screen && kind !== "picture") throw new Error(`--screen needs a PNG picture; ${file} is none`)
  if (screen) return recordOwnScreen(ctx, task, { ...added, screen }, bytes)
  const evidence = { ...from, kind, buildRevision: await buildRevision(ctx, task) } as const
  return recordEvidence(ctx, task, evidence, bytes)
}

/** `evidence add`: copy a picture or an output into the task and record whose run it is. */
export async function addEvidenceCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = parseAddArgs(args)
  if (!parsed.ok) return parsed
  const found = await requireTask(ctx)
  if (!found.ok) return found
  const read = await readEvidenceFile(ctx, parsed.data.file)
  if (!read.ok) return read
  try {
    return ok(await recordAdded(ctx, found.data, parsed.data, read.data))
  } catch (cause) {
    return err({ code: "bad_args", message: (cause as Error).message })
  }
}
