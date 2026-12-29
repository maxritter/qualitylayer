import type { Ctx } from "../../ctx.ts"
import { readAttestations } from "../attestations.ts"
import { plainAsk, splitAsk } from "../confirm-ask.ts"
import { type BuildLog, readBuildRecord } from "../docs/build-log.ts"
import { type PointState, pointStates } from "../done/points.ts"
import type { Item } from "../items.ts"
import { evidencePictureItems } from "./items-evidence.ts"
import { itemHash, makeItem } from "./items-helpers.ts"
import { headline } from "./review-notes.ts"
import type { Task } from "./store.ts"

/** What the reviewer wrote of a point it left to the person; undefined for any other point. */
const leftToThem = ({ proof }: PointState): string | undefined =>
  proof.flatMap((each) => (each.by === "reviewer" && each.verdict === "user" ? [each.text] : []))[0]

/** The points only the person can confirm: still to confirm, or confirmed by them. */
async function confirmPointItems(ctx: Ctx, task: Task): Promise<Item[]> {
  const attested = new Map((await readAttestations(ctx, task)).map((a) => [a.item, a]))
  return (await pointStates(ctx, task)).flatMap((found): Item[] => {
    const id = `done:${found.point.n}`
    const said = leftToThem(found)
    const a = attested.get(id)
    if (said === undefined || (a === undefined && found.state !== "yours")) return []
    const { ask, rest } = splitAsk(said)
    return [
      makeItem({
        id: `verify:confirm:${id}`,
        step: "verify",
        kind: "confirm",
        what: found.point.outcome,
        // The reviewer's words stay behind the question; whole unless they open with it.
        ...(rest === "" ? {} : { why: rest }),
        blocking: false,
        uncounted: true,
        ask: ask ?? (plainAsk(said) ? said : ""),
        ...(a === undefined
          ? {}
          : {
              state: "settled" as const,
              settledAt: a.at,
              answer: { kind: "confirm" as const, at: a.at, by: a.by, note: a.text },
            }),
      }),
    ]
  })
}

function judgeNoteItems(verdicts: BuildLog["verification"][number]["verdicts"]): Item[] {
  const found = new Set<string>()
  const items: Item[] = []
  for (const verdict of verdicts) {
    if (verdict.verdict !== "NOTE" || found.has(verdict.text)) continue
    found.add(verdict.text)
    items.push(
      makeItem({
        id: `verify:found:${itemHash(verdict.text, 8)}`,
        step: "verify",
        kind: "found",
        kindLabel: "Found while checking",
        what: headline(verdict.text),
        details: verdict.text,
        tag: "follow-up",
        uncounted: true,
      }),
    )
  }
  return items
}

/** The final review's items: the points only you can confirm, what the review noted, the pictures. */
export async function reviewItems(ctx: Ctx, task: Task): Promise<Item[]> {
  const last = (await readBuildRecord(ctx, task)).verification.at(-1)
  const [confirms, notes, pictures] = await Promise.all([
    confirmPointItems(ctx, task),
    judgeNoteItems(last?.verdicts ?? []),
    evidencePictureItems(ctx, task, last),
  ])
  // The screens are there to look at: none waits for an answer.
  const shown = pictures.map((picture) => ({ ...picture, uncounted: true as const }))
  return [...confirms, ...notes, ...shown]
}
