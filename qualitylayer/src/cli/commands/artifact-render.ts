// Multi-viewport artifact rendering and formatting helpers shared by `shot`, `show`, `check`, and `review`.

import { createHash } from "node:crypto"
import { existsSync } from "node:fs"
import { release } from "node:os"
import { basename, isAbsolute, join, resolve } from "node:path"
import { secondViewWidth } from "../../core/artifact/check.ts"
import type { PackOmission } from "../../core/artifact/pack.ts"
import {
  type ArtifactFile,
  type ArtifactHome,
  projectArtifactsRuntime,
} from "../../core/artifact/store.ts"
import { readConfig } from "../../core/config.ts"
import { answersFor } from "../../core/task/answers.ts"
import type { Task } from "../../core/task/store.ts"
import { trimEdgeCharacters } from "../../core/text-boundaries.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { packFolderPage } from "../../server/artifact-pack.ts"
import {
  type RenderBudget,
  renderArtifacts,
  type ShotDiagnostics,
  type ShotSpec,
} from "../../server/render.ts"
import { designHtml, isDesign } from "./artifact-design.ts"
import type { ArtifactFlags, Where } from "./artifact-shared.ts"
import { shownPage } from "./artifact-stop-page.ts"

export type View = { width: number; theme: "light" | "dark" }
export type TerminalShowView = { printed: string; picture?: string; guidance?: string }

/** How wide the App shows a stop's page beside the agent, its narrowest place on a desktop. */
export const STOP_PAGE_WIDTH = 680

/** The pictures `--matrix` draws: the authored width and a second supported viewport; each light, then dark. */
export function matrixViews(
  width: number,
  html = "",
  second = secondViewWidth(width, html),
): View[] {
  return [...new Set([width, second])].flatMap((each) => [
    { width: each, theme: "light" as const },
    { width: each, theme: "dark" as const },
  ])
}

/**
 * Draw a page in each view with one browser; every picture comes with what the page reported. With a
 * budget, a page or a browser that does not answer in time throws.
 */
export async function drawViews(
  chrome: string,
  html: string,
  views: View[],
  { budget, ...extra }: Partial<ShotSpec> & { budget?: RenderBudget },
  onRendered?: (html: string) => void,
): Promise<(View & ShotDiagnostics & { png: Uint8Array | Error })[]> {
  const reported: ShotDiagnostics[] = views.map(() => ({ errors: [], blocked: [] }))
  const pngs = await renderArtifacts(
    chrome,
    views.map((view, index) => ({
      html,
      spec: {
        ...extra,
        ...view,
        ...(index === 0 && onRendered ? { onRendered } : {}),
        // One view answers for the page: its scripts behave the same at every width and theme.
        probeResponsive: index === 0 && extra.probeResponsive === true,
        // Themes differ in colour, not in size: the light one tells for its width.
        probeCuts: view.theme === "light" && extra.probeCuts === true,
        onDiagnostics: (found: ShotDiagnostics) => {
          reported[index] = found
        },
      },
    })),
    budget,
  )
  return views.map((view, index) => ({
    ...view,
    ...(reported[index] as ShotDiagnostics),
    png: pngs[index] ?? new Error("no picture"),
  }))
}

export async function loadShotHtml(
  ctx: Ctx,
  entry: ArtifactFile,
  section?: string,
  /** The task a stop's page belongs to: its pictures and proof rows are filled in. */
  task: Task | null = null,
): Promise<Result<{ html: string; packing: PackOmission[] }>> {
  if (isDesign(entry)) {
    const html = await designHtml(entry, section)
    return html.ok ? ok({ html: html.data, packing: [] }) : html
  }
  // An artifact that is a folder is drawn as the App shows it: its entry page, packed.
  if (entry.folder !== undefined) {
    const packed = await packFolderPage(entry.folder.dir, basename(entry.path))
    if (!packed.ok) return packed
    const html = await shownPage(ctx, task, entry, packed.data.html)
    return ok({ html, packing: packed.data.omissions })
  }
  const html = await shownPage(ctx, task, entry, await ctx.fs.readFile(entry.path))
  return ok({ html, packing: [] })
}

export type ShotPathSpec = {
  at: Where
  entry: ArtifactFile
  flags: ArtifactFlags
  view: View
  home?: ArtifactHome
}

export function shotOutputPath(ctx: Ctx, spec: ShotPathSpec): string {
  const { at, entry, flags, view, home } = spec
  if (typeof flags.out === "string")
    return isAbsolute(flags.out) ? flags.out : resolve(ctx.env.cwd(), flags.out)
  const section = typeof flags.section === "string" ? flags.section : undefined
  const slug =
    section !== undefined
      ? `-${trimEdgeCharacters(section.toLowerCase().replace(/[^a-z0-9]+/g, "-"), "-")}`
      : ""
  const pagePart = flags.page !== undefined ? `-${basename(entry.path, ".html")}` : ""
  const queryPart =
    typeof flags.query === "string"
      ? `-${createHash("sha256").update(flags.query).digest("hex").slice(0, 10)}`
      : ""
  const viewsPart = flags.views === true ? "-views" : ""
  const framePart =
    typeof flags.frame === "string"
      ? `-${flags.frame.slice(0, 8)}`
      : typeof flags.revision === "string"
        ? `-${flags.revision.slice(0, 13)}`
        : ""
  const shotsRoot =
    home?.scope === "task"
      ? join(home.runtimeDir, "artifacts", "shots")
      : join(projectArtifactsRuntime(ctx, at.repo.id), "shots")
  return join(
    shotsRoot,
    `${entry.name}${pagePart}${framePart}${viewsPart}${slug}${queryPart}-${view.theme}-${view.width}.png`,
  )
}

export function formatShowMessage(input: {
  terminalView?: TerminalShowView
  openedOk: boolean
  source: { html_written: boolean; reread_required: boolean }
  entry: ArtifactFile
  fresh: number
  unbound: boolean
}): string {
  const { terminalView, openedOk, source, entry, fresh, unbound } = input
  const lead = terminalView
    ? (terminalView.guidance ?? "Review the page sketch and its screenshot file in the chat.")
    : openedOk
      ? "Opened the latest artifact in the App."
      : "The App shows the latest under Artifacts, marked as updated; it does not come to the front for it."
  const reread = source.reread_required
    ? ` ${source.html_written ? "Wrote the change note into" : "Touched the timestamp of"} ${entry.file}. Re-read ${entry.path} before editing it again.`
    : ""
  const freshNote =
    fresh > 0
      ? ` ${fresh} new comment${fresh === 1 ? "" : "s"} on it: qualitylayer artifact comments ${entry.name}`
      : ""
  const unboundNote = unbound
    ? ` This note changed ${entry.file}, which the approved Plan binds: record it with the command in \`then_do\` (--by user --asked "<their exact words>" once the person agreed to the change).`
    : ""
  return `${lead}${reread}${freshNote}${unboundNote}`
}

export async function isTerminalShow(ctx: Ctx, at: Where, flags: ArtifactFlags): Promise<boolean> {
  if (flags.terminal === true) return true
  return (
    answersFor(
      await readConfig(ctx),
      {
        os: process.platform,
        release: release(),
        env: ctx.env,
        exists: existsSync,
        has: (command) => Bun.which(command) !== null,
      },
      at.task?.answers,
    ) === "terminal"
  )
}
