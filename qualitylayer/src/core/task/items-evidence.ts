import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { filesIn } from "../../files.ts"
import { proofOf } from "../acceptance.ts"
import type { BuildLog } from "../docs/build-log.ts"
import { doneMeansOf } from "../docs/done-means.ts"
import { evidenceName } from "../docs/names.ts"
import type { Item, ItemMedia } from "../items.ts"
import { humanizeName, IMAGE, itemHash, MAX_PICTURES, makeItem } from "./items-helpers.ts"
import type { Task } from "./store.ts"

type VerificationIteration = BuildLog["verification"][number]

function buildScreenshotMedia(
  name: string,
  verdicts: VerificationIteration["verdicts"],
  points: { n: number; outcome: string }[],
  steps: { id: string; points: number[] }[],
): ItemMedia {
  const citing = verdicts.filter((v) => v.text.includes(`evidence/${name}`))
  const pointsOf = (v: { kind: string; subject: string }): number[] =>
    v.kind === "done"
      ? [Number(v.subject)]
      : v.kind === "acceptance"
        ? (steps.find((s) => s.id === v.subject.toUpperCase())?.points ?? [])
        : []
  const proves = citing
    .filter((v) => v.verdict !== "FAIL" && v.verdict !== "MISSING")
    .flatMap((v) =>
      pointsOf(v).flatMap((n) => {
        const point = points.find((p) => p.n === n)
        return point !== undefined ? [{ n: point.n, point: point.outcome }] : []
      }),
    )
  const also = citing
    .filter((v) => v.kind !== "done")
    .map((v) => (v.subject === "" ? v.kind : `${v.kind} ${v.subject}`))
  return {
    kind: "screenshot",
    name,
    ...(proves.length > 0 ? { proves } : {}),
    ...(also.length > 0 ? { also } : {}),
  }
}

export async function evidencePictureItems(
  ctx: Ctx,
  task: Task,
  last: VerificationIteration | undefined,
): Promise<Item[]> {
  const [points, list, files] = await Promise.all([
    doneMeansOf(ctx, task),
    proofOf(ctx, task),
    filesIn(ctx.fs, join(task.dir, "evidence"), true),
  ])
  const evidence = files.filter((n) => IMAGE.test(n))
  const verdicts = last?.verdicts ?? []
  const pictures = (last?.pictures ?? [])
    .map((p) => ({ name: evidenceName(p.file), caption: p.caption }))
    .filter((p) => evidence.includes(p.name))
  const shown =
    pictures.length > 0
      ? pictures
      : evidence.slice(0, MAX_PICTURES).map((name) => ({ name, caption: humanizeName(name) }))
  return shown.slice(0, MAX_PICTURES).map((picture) =>
    makeItem({
      id: `verify:result:${itemHash(picture.name, 8)}`,
      step: "verify",
      kind: "result",
      what: picture.caption !== "" ? picture.caption : humanizeName(picture.name),
      media: buildScreenshotMedia(picture.name, verdicts, points, list.steps),
    }),
  )
}
