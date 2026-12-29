// The points of Done means as people read them: `1. <one sentence somebody can check>`. A Plan of 16.0
// wrote a `### 1.` heading per point with its steps in a table; both read the same here. Pure text in,
// points out, so the App's pages use it too.

import type { Ctx } from "../../ctx.ts"
import type { Task } from "../task/store.ts"
import { includingAdded } from "./added.ts"
import { sectionText } from "./build-log-edit.ts"
import { parseDoc } from "./frontmatter.ts"
import { folderDoc } from "./names.ts"
import { proofOfSection } from "./proof-list.ts"

export type DonePoint = { n: number; outcome: string; how: string; steps?: string[] }

const FENCE = /^\s*(```|~~~)/
const ITEM = /^\s{0,3}(\d+)[.)]\s+(\S.*)$/

/** Emphasis and line breaks go; code keeps its words. */
const plain = (text: string): string =>
  text
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/`/g, "")
    .replace(/\s+/g, " ")
    .trim()

/** The numbered sentences, each with the lines that continue it. */
function numbered(section: string): DonePoint[] {
  const points: DonePoint[] = []
  let fenced = false
  let open = false
  for (const line of section.split(/\r?\n/)) {
    if (FENCE.test(line)) fenced = !fenced
    if (fenced) continue
    const item = ITEM.exec(line)
    const last = points.at(-1)
    if (item !== null) {
      points.push({ n: Number(item[1]), outcome: item[2] ?? "", how: "" })
      open = true
    } else if (line.trim() === "" || line.startsWith("#")) open = false
    else if (open && last !== undefined) last.outcome = `${last.outcome} ${line.trim()}`
  }
  return points.map((point) => ({ ...point, outcome: plain(point.outcome) }))
}

/** The points of a Done means section, with or without its heading. */
export function donePoints(section: string): DonePoint[] {
  // Until version 17: a Plan written by 16.0 has a heading per point and its steps in a table.
  if (/^###\s+\d+[.)]/m.test(section))
    return proofOfSection(section).points.map(({ n, text, how, steps }) => ({
      n,
      outcome: text,
      how,
      ...(steps.length > 0 ? { steps: steps.map(({ id }) => id) } : {}),
    }))
  return numbered(section)
}

/** The task's points, numbered as the Plan wrote them, later additions included. */
export async function doneMeansOf(ctx: Ctx, task: Pick<Task, "dir">): Promise<DonePoint[]> {
  const path = `${task.dir}/${folderDoc("plan")}`
  if (!(await ctx.fs.exists(path))) return []
  return donePoints(
    sectionText(includingAdded(parseDoc(await ctx.fs.readFile(path)).body), "Done means"),
  )
}
