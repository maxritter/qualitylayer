// `qualitylayer evidence add`: a picture or an output of the agent's own run, copied into the task.

import { basename, extname, join } from "node:path"
import { followWork } from "../../core/done/at-hand.ts"
import { provePoints } from "../../core/done/prove-points.ts"
import { commandLine } from "../../core/done/runs.ts"
import { EVIDENCE_RUNS_KEPT } from "../../core/home-caps.ts"
import { type EvidenceSource, isBefore, safeScreenKey } from "../../core/review/screen-evidence.ts"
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
  evidenceSources,
  type Flags,
  isTheme,
  pointsOf,
  pointsSaid,
  type TakenSource,
  takenSources,
  unknownEvidenceOption,
  WRONG_THEME,
} from "./evidence-args.ts"
import { type GivenFile, readFiles } from "./evidence-files.ts"
import { parseArgs, requireTask } from "./shared.ts"

export const ADD_USAGE = `usage: qualitylayer evidence add --point <n>[,<n>] -- <command>   (QualityLayer runs it and keeps the result as the proof of those Done means sentences; \`qualitylayer done --prove "<n>[,<n>]: <command>"\` takes several commands in one go) · evidence add <file>... [--point <n>[,<n>]] [--screen <name> [--theme light|dark]] [--run <id>] [--mode scripted|real-session]   (PNG pictures or text outputs of your own run; a task keeps its ${EVIDENCE_RUNS_KEPT} latest runs and the run that passed; --screen names the screen a picture shows)`

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

type AddArgs = {
  files: string[]
  from: EvidenceSource[]
  screen?: { key: string; theme: "light" | "dark" }
}

const ADD_OPTIONS = ["run", "point", "step", "mode", "screen", "theme"]

/** The screen a picture shows; a string says what is wrong with the options. */
function shownScreen(flags: Flags, files: number): AddArgs["screen"] | string {
  const { screen, theme = "light" } = flags
  if (screen === undefined)
    return flags.theme === undefined ? undefined : "--theme says how a --screen was shown"
  if (typeof screen !== "string" || !safeScreenKey(screen))
    return "--screen names a screen as `evidence shot` does: page#section, or its name in letters, digits and dashes"
  if (files > 1) return "--screen names the screen of one picture"
  return isTheme(theme) ? { key: screen, theme } : WRONG_THEME
}

function parseAddArgs(args: string[]): Result<AddArgs> {
  const { positional, flags } = parseArgs(args, ADD_OPTIONS)
  const [, ...files] = positional
  // Named before the usage: an option that is not known leaves its value among the words.
  const unknown = unknownEvidenceOption(flags, ADD_OPTIONS, ADD_USAGE)
  if (unknown !== null) return bad(unknown)
  if (files.length === 0) return bad(ADD_USAGE)
  const from = evidenceSources(flags)
  if (typeof from === "string") return bad(from)
  const screen = shownScreen(flags, files.length)
  if (typeof screen === "string") return bad(screen)
  return ok({ files, from, ...(screen ? { screen } : {}) })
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
  { from, screen }: Pick<AddArgs, "screen"> & { from: readonly TakenSource[] },
  { file, bytes }: GivenFile,
): Promise<Result<object[]>> {
  const kind = PNG_MAGIC.every((byte, i) => bytes[i] === byte) ? "picture" : "output"
  if (screen && kind !== "picture") return bad(`--screen needs a PNG picture; ${file} is none`)
  const name = basename(file, extname(file)).slice(0, 80)
  const kept: object[] = []
  try {
    for (const each of from) {
      const row = screen
        ? await recordOwnScreen(ctx, task, { from: each, screen }, bytes)
        : await recordEvidence(ctx, task, { ...each, kind, name }, bytes)
      kept.push({ ...row, ...beforeNote(row) })
    }
    return ok(kept)
  } catch (cause) {
    return bad((cause as Error).message)
  }
}

/** `evidence add --point <n>[,<n>] -- <command>`: QualityLayer runs the command itself, once. */
async function proveByCommand(ctx: Ctx, args: string[], given: string[]): Promise<Result<unknown>> {
  const { positional, flags } = parseArgs(args, ["point"])
  const points = pointsOf(flags.point)
  const command = commandLine(given)
  const odd = positional.length > 1 || Object.keys(flags).length !== 1
  if (odd || points === null || command === "") return bad(ADD_USAGE)
  const found = await requireTask(ctx)
  if (!found.ok) return found
  const proven = await provePoints(ctx, found.data, { points, command })
  if (!proven.ok || proven.data.by !== "command") return proven
  await followWork(ctx, found.data)
  const { exit, log, current } = proven.data
  return ok({
    ...pointsSaid(points),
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

/** `evidence add`: copy pictures or outputs into the task and record whose run they are. */
export async function addEvidenceCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const dash = args.indexOf("--")
  if (dash !== -1) return proveByCommand(ctx, args.slice(0, dash), args.slice(dash + 1))
  const parsed = parseAddArgs(args)
  if (!parsed.ok) return parsed
  const found = await requireTask(ctx)
  return found.ok ? addFiles(ctx, found.data, parsed.data) : found
}

async function addFiles(ctx: Ctx, task: Task, { files, from, screen }: AddArgs) {
  const sources = await takenSources(ctx, task, from)
  if (!sources.ok) return sources
  const given = await readFiles(ctx, files)
  if (!given.ok) return given
  const kept: object[] = []
  for (const each of given.data) {
    const shown = { from: sources.data, ...(screen ? { screen } : {}) }
    const rows = await recordAdded(ctx, task, shown, each)
    if (!rows.ok) return rows
    kept.push(...rows.data)
  }
  if (!sources.data.some(isBefore)) await followWork(ctx, task)
  return ok(kept.length === 1 ? kept[0] : { added: kept })
}
