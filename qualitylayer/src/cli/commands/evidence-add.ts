// `qualitylayer evidence add`: a picture or an output of the agent's own run, copied into the task.

import { basename, extname, join, resolve } from "node:path"
import { provePoint } from "../../core/done/points.ts"
import { commandLine } from "../../core/done/runs.ts"
import { EVIDENCE_RUNS_KEPT, SCREEN_MAX_BYTES } from "../../core/home-caps.ts"
import { type EvidenceSource, safeScreenKey } from "../../core/review/screen-evidence.ts"
import {
  checkedScreenPng,
  recordEvidence,
  recordScreen,
  screenSurfaces,
} from "../../core/review/screens.ts"
import { imageSize } from "../../core/review/screens-png.ts"
import type { Task } from "../../core/task/store.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import {
  bad,
  beforeNote,
  evidenceSource,
  type Flags,
  isTheme,
  type TakenSource,
  takenSource,
  unknownEvidenceOption,
  WRONG_THEME,
} from "./evidence-args.ts"
import { parseArgs, requireTask } from "./shared.ts"

export const ADD_USAGE = `usage: qualitylayer evidence add --point <n> -- <command>   (QualityLayer runs it and keeps the result as the proof of that Done means sentence) · evidence add <file> [--point <n>] [--screen <name> [--theme light|dark]] [--run <id>] [--mode scripted|real-session]   (a PNG picture or a text output of your own run; a task keeps its ${EVIDENCE_RUNS_KEPT} latest runs and the run that passed; --screen names the screen a picture shows)`

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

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

const ADD_OPTIONS = ["run", "point", "step", "mode", "screen", "theme"]

/** The screen a picture shows; a string says what is wrong with the options. */
function shownScreen(flags: Flags): AddArgs["screen"] | string {
  const { screen, theme = "light" } = flags
  if (screen === undefined)
    return flags.theme === undefined ? undefined : "--theme says how a --screen was shown"
  if (typeof screen !== "string" || !safeScreenKey(screen))
    return "--screen names a screen as `evidence shot` does: page#section, or its name in letters, digits and dashes"
  return isTheme(theme) ? { key: screen, theme } : WRONG_THEME
}

function parseAddArgs(args: string[]): Result<AddArgs> {
  const { positional, flags } = parseArgs(args, ADD_OPTIONS)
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
  { from, screen }: { from: TakenSource; screen: NonNullable<AddArgs["screen"]> },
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
    },
    png,
  )
}

/** Records the file's bytes: beside its planned drawing when a screen is named, else on its own. */
async function recordAdded(
  ctx: Ctx,
  task: Task,
  { from: given, screen, file }: AddArgs,
  bytes: Uint8Array,
): Promise<Result<unknown>> {
  const kind = PNG_MAGIC.every((byte, i) => bytes[i] === byte) ? "picture" : "output"
  if (screen && kind !== "picture") return bad(`--screen needs a PNG picture; ${file} is none`)
  const taken = await takenSource(ctx, task, given)
  if (!taken.ok) return taken
  const from = taken.data
  const name = basename(file, extname(file)).slice(0, 80)
  try {
    const row = screen
      ? await recordOwnScreen(ctx, task, { from, screen }, bytes)
      : await recordEvidence(ctx, task, { ...from, kind, name }, bytes)
    return ok({ ...row, ...beforeNote(row) })
  } catch (cause) {
    return bad((cause as Error).message)
  }
}

/** `evidence add --point <n> -- <command>`: QualityLayer runs the command itself. */
async function proveByCommand(ctx: Ctx, args: string[], given: string[]): Promise<Result<unknown>> {
  const { positional, flags } = parseArgs(args, ["point"])
  const n = Number(flags.point)
  const command = commandLine(given)
  if (positional.length > 1 || Object.keys(flags).length !== 1 || !(n > 0) || command === "")
    return bad(ADD_USAGE)
  const found = await requireTask(ctx)
  if (!found.ok) return found
  const proven = await provePoint(ctx, found.data, n, command)
  if (!proven.ok || proven.data.by !== "command") return proven
  const { exit, log, current } = proven.data
  return ok({
    point: n,
    passed: exit === 0 && current,
    exit,
    file: log,
    log: join(found.data.dir, log),
    ...(current
      ? {}
      : {
          note: "The code it ran on changed meanwhile or could not be read, so it proves nothing: run it again, or add its output as a file with `qualitylayer evidence add <file> --point <n>`.",
        }),
  })
}

/** `evidence add`: copy a picture or an output into the task and record whose run it is. */
export async function addEvidenceCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const dash = args.indexOf("--")
  if (dash !== -1) return proveByCommand(ctx, args.slice(0, dash), args.slice(dash + 1))
  const parsed = parseAddArgs(args)
  if (!parsed.ok) return parsed
  const found = await requireTask(ctx)
  if (!found.ok) return found
  const read = await readEvidenceFile(ctx, parsed.data.file)
  if (!read.ok) return read
  return recordAdded(ctx, found.data, parsed.data, read.data)
}
