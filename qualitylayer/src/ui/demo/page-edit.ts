// Edit on a page of the demo: the App's own code reads and changes the texts, as the server does with a
// page's source. What is typed belongs to this tab; nothing is written anywhere.

import { pageChanges } from "../../core/artifact/page-changes.ts"
import type { PageEditState } from "../../core/artifact/page-edit.ts"
import { changePageStyle, changePageText, inlineRuns } from "../../core/artifact/page-text.ts"
import { pageUnits } from "../../core/artifact/page-units.ts"
import type { PageStyle } from "../../core/artifact/source-style.ts"
import { stopPageName, stopPageOfFile } from "../../core/stop/names.ts"
import { withBridge, withoutBridge } from "../../server/artifact-bridge.ts"
import type { TaskDetail } from "../api.ts"
import type { DemoPages } from "./fetch-artifacts.ts"
import { DemoRefusal } from "./refusal.ts"

type Where = { scope: "task" | "project"; id: string }
type Kept = { html: string; past: string[]; future: string[]; told: string }
type Edited = Kept & { opened?: Kept & { session: unknown } }

const edits = new Map<string, Edited>()
const keyOf = ({ scope, id }: Where, file: string) => `${scope}/${id}/${file}`

/** The page as the visitor changed it; undefined while they did not. */
export const editedDemoPage = (where: Where, file: string): string | undefined =>
  edits.get(keyOf(where, file))?.html

const EDIT = /^\/api\/(task|project)s\/([^/]+)\/artifacts\/([^/]+)\/edit$/

const stateOf = ({ html, past, future, told }: Edited): PageEditState => ({
  revision: `demo-${past.length}-${html.length}`,
  locked: null,
  units: pageUnits(html).map(({ unit }) => unit),
  canUndo: past.length > 0,
  canRedo: future.length > 0,
  changes: pageChanges(told, html),
  // The demo forgets everything with its tab: nothing is ever left from before.
  before: 0,
})

function step(page: Edited, undo: boolean) {
  const [from, to] = undo ? [page.past, page.future] : [page.future, page.past]
  const before = from.pop()
  if (before === undefined) throw new DemoRefusal("canvas-history")
  to.push(page.html)
  page.html = before
}

/** Cancel brings back what stood there before the first change of this time of editing. */
function noteOpened(page: Edited, session: unknown) {
  if (page.opened?.session === session) return
  const { html, past, future, told } = page
  page.opened = { session, html, past: [...past], future: [...future], told }
}

function change(page: Edited, op: Record<string, unknown>) {
  if (op.kind === "back") {
    const { opened } = page
    // Loaded again, the demo has forgotten the edits themselves.
    if (opened?.session !== op.session || opened === undefined) return
    const { html, past, future, told } = opened
    return Object.assign(page, { html, past, future, told, opened: undefined })
  }
  if (op.kind !== "told") noteOpened(page, op.session)
  if (op.kind === "undo" || op.kind === "redo") return step(page, op.kind === "undo")
  if (op.kind === "told") {
    page.told = page.html
    return
  }
  const at = { unit: String(op.unit), was: String(op.was) }
  const html =
    op.kind === "style"
      ? changePageStyle(page.html, {
          ...at,
          property: op.property as PageStyle,
          value: String(op.value),
        })
      : changePageText(page.html, { ...at, runs: inlineRuns(op.runs) })
  // As the server does it: what stands there already is no change.
  if (html === page.html) return
  page.past.push(page.html)
  page.future.length = 0
  page.html = html
}

const TAKEN_IN_MS = 12_000

/** The demo's planner brings the Plan's text in line a moment after it was told. */
export const demoPlanner =
  (get: (id: string) => TaskDetail, onChange: () => void) =>
  (id: string): void => {
    const { gate } = get(id)
    if (gate?.decision !== "pending") return
    const edited = { at: Date.now() }
    gate.edited = edited
    onChange()
    setTimeout(() => {
      if (gate.edited !== edited) return
      delete gate.edited
      onChange()
    }, TAKEN_IN_MS)
  }

/** The answer to one request about editing a page, or null for any other request. */
export async function demoPageEdit(
  pathname: string,
  op: () => Promise<Record<string, unknown>>,
  { artifactPage: read, planEdited }: Pick<DemoPages, "artifactPage" | "planEdited">,
): Promise<object | null> {
  const [, scope, id, encoded] = EDIT.exec(pathname) ?? []
  if (scope === undefined || id === undefined || encoded === undefined) return null
  const where = { scope: scope as Where["scope"], id: decodeURIComponent(id) }
  const file = decodeURIComponent(encoded)
  const key = keyOf(where, file)
  const html = edits.has(key) ? "" : withBridge(withoutBridge(await read(where, file)))
  const page = edits.get(key) ?? { html, past: [], future: [], told: html }
  const asked = await op()
  if (asked.kind === undefined) return stateOf(page)
  edits.set(key, page)
  const { html: was } = page
  change(page, asked)
  if (asked.kind === "told" && stopPageOfFile(file) === stopPageName("plan")) planEdited?.(where.id)
  return asked.kind === "told"
    ? stateOf(page)
    : { ...stateOf(page), wrote: page.html !== was, html: page.html }
}
