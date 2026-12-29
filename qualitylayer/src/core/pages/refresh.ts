// QualityLayer keeps a task's documents current: only the text between their markers is
// QualityLayer's, written by the module of each document's role (render.ts). It writes only what it
// wrote before (or an empty marker): text an agent changed stays as it is, and validation sends it
// back. A file is written only when its text changes; no document is written whole or created here.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { fillMarkers, type Marker, markerKey, parseMarkers } from "../docs/markers.ts"
import { agentFileOf, type DocRole, folderDoc, taskRoles } from "../docs/names.ts"
import { resolveRepo } from "../paths.ts"
import { isCurrentLayout, resolveTask, type Task } from "../task/store.ts"
import {
  fingerprint,
  ownText,
  type PagesRecord,
  readPagesRecord,
  withPagesLock,
  writePagesRecord,
  writeVerifyLanes,
} from "./record.ts"
import { EVIDENCE_HEADING, PAGE_HEADING, type PageState, stepFill } from "./render.ts"
import { pageState } from "./state.ts"

export type Refreshed = { written: string[] }

/**
 * Bring every document of a task up to date with its state. Never fails the caller: a page
 * QualityLayer cannot write now is written at the next refresh. `review`: the final approval saves
 * the person's review, so Verify's review sections are written whatever its mode says (a shipped
 * task is written only then: afterwards its files keep what the person approved).
 */
export async function refreshPages(
  ctx: Ctx,
  task: Task,
  options: { review?: true } = {},
): Promise<Refreshed> {
  // A task made with an earlier workflow is read, never rewritten.
  if ((task.stage === "shipped" && options.review !== true) || !isCurrentLayout(task))
    return { written: [] }
  try {
    return await withPagesLock(ctx, task.runtimeDir, () => refresh(ctx, task, options))
  } catch {
    return { written: [] }
  }
}

async function refresh(ctx: Ctx, task: Task, options: { review?: true }): Promise<Refreshed> {
  const state = await pageState(ctx, task, options)
  const record = await readPagesRecord(ctx, task.runtimeDir)
  const before = JSON.stringify(record)
  const written: string[] = []
  for (const role of taskRoles(task.type)) {
    // The step file and its agents' file are both QualityLayer's to keep current.
    for (const doc of [folderDoc(role), agentFileOf(role)]) {
      const path = join(task.dir, doc)
      if (!(await ctx.fs.exists(path))) continue
      const text = await ctx.fs.readFile(path)
      const own =
        doc === agentFileOf(role)
          ? withEvidenceSection(text, role, state)
          : withPageSection(text, role, state)
      const next = fillDoc(own, doc, stepFill(role, state, doc), record)
      if (next !== text) {
        await ctx.fs.writeFile(path, next)
        written.push(doc)
      }
    }
  }
  if (JSON.stringify(record) !== before) await writePagesRecord(ctx, task.runtimeDir, record)
  if (state.records !== undefined && task.stage === "verify")
    await writeVerifyLanes(ctx, task.runtimeDir, state.records.lanes, ctx.clock.now())
  return { written }
}

/** After a command: the documents of the task it worked on. Never fails the command. */
export async function refreshCurrent(ctx: Ctx): Promise<void> {
  try {
    const repo = await resolveRepo(ctx)
    if (!repo.ok) return
    const task = await resolveTask(ctx, repo.data)
    if (task !== null) await refreshPages(ctx, task)
  } catch {
    // A page is written again at the next command.
  }
}

/**
 * The Plan's agents' file with its *Evidence behind the choices* section, which QualityLayer adds once
 * the Plan has answered a question that carried evidence: the card never shows it, so this is where
 * the agents (and a curious person) read where each choice's facts came from. The agent never writes it.
 */
export function withEvidenceSection(text: string, role: DocRole, state: PageState): string {
  if (role !== "plan" || (state.evidence?.length ?? 0) === 0) return text
  if (parseMarkers(text).markers.some((m) => m.name === "evidence")) return text
  return `${text.trimEnd()}\n\n## ${EVIDENCE_HEADING}\n\n<!-- ql:evidence -->\n<!-- /ql:evidence -->\n`
}

const PAGE_SECTION = new RegExp(
  `^## ${PAGE_HEADING}\\n\\n<!-- ql:page -->\\n[\\s\\S]*?<!-- /ql:page -->\\n+`,
  "m",
)

function addPageSection(text: string): string {
  if (parseMarkers(text).markers.some((m) => m.name === "page")) return text
  return text.replace(
    /^## Code$/m,
    `## ${PAGE_HEADING}\n\n<!-- ql:page -->\n<!-- /ql:page -->\n\n## Code`,
  )
}

/**
 * Verify's file with its *What changed* section, which QualityLayer adds once the result page is drawn
 * and takes away again when the person approved without one.
 */
function withPageSection(text: string, role: DocRole, state: PageState): string {
  if (role !== "verify" || state.resultStory === undefined) return text
  return state.resultStory === "" ? text.replace(PAGE_SECTION, "") : addPageSection(text)
}

/** A document with each marker's text written from the state, where the text is still QualityLayer's. */
function fillDoc(
  text: string,
  doc: string,
  fill: (marker: Marker) => string | null,
  record: PagesRecord,
): string {
  const mine = record[doc]
  const kept: Record<string, string> = {}
  const next = fillMarkers(text, (marker) => {
    const key = markerKey(marker)
    if (!ownText(mine, key, marker.fallback)) return null
    const written = fill(marker)
    if (written === null) return null
    kept[key] = fingerprint(written)
    return written
  })
  // The markers an agent changed keep what QualityLayer last wrote there, so validation sees it.
  for (const marker of parseMarkers(next).markers) {
    const key = markerKey(marker)
    if (kept[key] === undefined && mine?.[key] !== undefined) kept[key] = mine[key]
  }
  record[doc] = kept
  return next
}
