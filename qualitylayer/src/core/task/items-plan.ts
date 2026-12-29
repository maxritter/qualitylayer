import { basename } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { withoutAdded } from "../docs/added.ts"
import { sectionText } from "../docs/build-log.ts"
import { parseFence } from "../docs/fragments.ts"
import { parseDoc } from "../docs/frontmatter.ts"
import { sectionRanges } from "../docs/rules/types.ts"
import { artifactPath, extractFences, type Fence } from "../docs/visuals.ts"
import { doneMeans } from "../done-means.ts"
import { pageOf } from "../factory/page-schema.ts"
import { pinnedRunOf } from "../factory-runtime/stage-text.ts"
import { type Item, KIND_LABEL } from "../items.ts"
import { crossesBoundary } from "../scaling.ts"
import { taskFlow } from "../task-flow.ts"
import { decideIds, decisionItems } from "./items-decisions.ts"
import {
  bulletsOf,
  headingAbove,
  humanizeName,
  makeItem,
  plainText,
  readOptionalText,
  splitReason,
  withoutComments,
} from "./items-helpers.ts"
import { type Task, taskDocPath } from "./store.ts"

export {
  askedItems,
  planParts,
  teammateItems,
} from "./items-plan-parts.ts"

function mockupItemFromFence(fence: Fence, lines: string[], count: number): Item | null {
  if (fence.kind === "wireframe" || fence.kind === "panel") {
    const parsed = parseFence(fence.kind, fence.body)
    if (parsed.fragment === "" || parsed.header.name === undefined) return null
    return makeItem({
      id: `plan:fence:${parsed.header.name}`,
      step: "plan",
      kind: "mockup",
      what: parsed.header.title ?? humanizeName(parsed.header.name),
      media: { kind: fence.kind, name: parsed.header.name, source: fence.body },
    })
  }
  if (fence.kind !== "artifact") return null
  const found = artifactPath(fence)
  if (!("path" in found)) return null
  const name = found.path.replace(/^artifacts\//, "")
  const heading = headingAbove(lines, fence.line)
  return makeItem({
    id: `plan:mockup:${count + 1}`,
    step: "plan",
    kind: "mockup",
    what: heading !== null && heading !== "Interface" ? heading : humanizeName(basename(name)),
    media: { kind: "artifact", name },
  })
}

/** The screens under Interface; a page without that section may show them anywhere in the Plan. */
function interfaceMockupItems(body: string, ownPage: boolean): Item[] {
  const interfaceRange =
    sectionRanges(body).find((r) => r.heading === "Interface") ??
    (ownPage ? { start: 1, end: Number.POSITIVE_INFINITY } : undefined)
  if (interfaceRange === undefined) return []
  const lines = body.split(/\r?\n/)
  const items: Item[] = []
  for (const fence of extractFences(body)) {
    if (fence.line < interfaceRange.start || fence.line >= interfaceRange.end) continue
    const item = mockupItemFromFence(fence, lines, items.length)
    if (item !== null) items.push(item)
  }
  return items
}

function doneMeansItem(body: string, task: Task): Item | null {
  const done = doneMeans(sectionText(body, "Done means"))
  if (done.length === 0) return null
  return makeItem({
    id: "plan:done:1",
    step: "plan",
    kind: "done",
    uncounted: true,
    blocking: false,
    kindLabel: `${KIND_LABEL.done} · ${done.length}`,
    what:
      task.type === "bugfix"
        ? "The checks the fix must pass"
        : "The checks the finished change must pass",
    count: done.length,
    answers: { options: [], link: "change" },
    children: done.map((point, index) =>
      makeItem({
        id: `plan:done:1:${index + 1}`,
        step: "plan",
        kind: "done",
        uncounted: true,
        blocking: false,
        what: point.outcome,
        ...(point.how !== "" ? { why: point.how } : {}),
        answers: { options: [] },
      }),
    ),
  })
}

function decidedForYouItem(body: string): Item | null {
  const decided = bulletsOf(sectionText(body, "Decisions made for you"))
  if (decided.length === 0) return null
  return makeItem({
    id: "plan:decided:1",
    step: "plan",
    kind: "decided",
    kindLabel: `${KIND_LABEL.decided} · ${decided.length}`,
    what: "Change any you disagree with",
    count: decided.length,
    children: decided.map((line, index) => {
      const [what, why] = splitReason(plainText(line))
      return makeItem({
        id: `plan:decided:1:${index + 1}`,
        step: "plan",
        kind: "decided",
        what,
        ...(why !== undefined ? { why } : {}),
        answers: { options: [], link: "change" },
      })
    }),
  })
}

function markDocumentary(rows: Item[]): Item[] {
  return rows.map((item) =>
    item.call !== undefined
      ? item
      : {
          ...item,
          uncounted: true,
          ...(item.children ? { children: markDocumentary(item.children) } : {}),
        },
  )
}

/** The Plan's items, from the Plan and the flow: the order of the Plan page. */
export async function planItems(ctx: Ctx, task: Task): Promise<Item[]> {
  const planText = await readOptionalText(ctx, taskDocPath(task, "plan"))
  if (planText.trim() === "") return []
  const body = withoutComments(withoutAdded(parseDoc(planText).body))
  const ownPage = pageOf(await pinnedRunOf(ctx, task), "plan") !== null
  const items: Item[] = [
    ...interfaceMockupItems(body, ownPage),
    ...decisionItems(body, decideIds(planText)),
  ]
  const doneItem = doneMeansItem(body, task)
  if (doneItem) items.push(doneItem)
  const decidedItem = decidedForYouItem(body)
  if (decidedItem) items.push(decidedItem)
  const flowed = await taskFlow(ctx, task)
  const boundary = flowed.signals.trustBoundary
  const checks = flowed.flow.changeSecondOpinion
    ? ["A second agent reads the Plan and the change."]
    : []
  items.push(
    makeItem({
      id: "plan:extra-review:1",
      step: "plan",
      kind: "extra-review",
      what: crossesBoundary(boundary)
        ? `A security review runs before your review: ${plainText(boundary ?? "")} crosses a trust boundary`
        : "None planned: no login, secret or outside input changes",
      ...(checks.length > 0 ? { why: checks.join(" ") } : {}),
    }),
  )
  return markDocumentary(items)
}
