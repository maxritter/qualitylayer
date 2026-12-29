import { parsePatchFiles } from "@pierre/diffs"
import type { ArtifactAnchor } from "../../src/core/artifact/format.ts"
import { changesEdge } from "../../src/core/factory-runtime/stage-hold.ts"
import type { Comment } from "../../src/core/gate/comments.ts"
import { findingFileStamp, lineDraftsAfter } from "../../src/core/review/line-drafts.ts"
import type { Walkthrough } from "../../src/core/review/walkthrough.ts"
import type { ResolvedFactoryRun } from "../../src/factory-contracts.ts"
import { codeChange } from "../../src/ui/review-workspace/code-change.ts"
import { parseReviewPatch } from "../../src/ui/review-workspace/patch.ts"
import { type DiffPage, readDiffPages } from "../../src/ui/review-workspace/read-diff.ts"

export type FixtureApi = (path: string, init?: RequestInit) => Promise<Response>
export type ReturnTrip = {
  attempt: string
  stop: string
  expectedStage: string
  digest: string
  pageComment: Comment
  codeComment: Comment
  returned?: { attempt: string; stage: string; digest: string }
}

export function changeTarget(run: ResolvedFactoryRun, stop: string, gate: string) {
  const stage = run.pinnedSpec.blueprint.stages[stop]
  const to = stage && changesEdge(stage, gate)
  if (!to) throw new Error(`No changes-requested edge for ${stop}/${gate}`)
  return to.stage
}

export function checkEdge(run: ResolvedFactoryRun, trip: ReturnTrip) {
  const at = run.attempts.findIndex((a) => a.attemptId === trip.attempt)
  const sent = run.attempts[at]
  const next = run.attempts[at + 1]
  if (
    sent?.transitionTaken?.fact !== "gate.changes-requested" ||
    sent.transitionTaken.to !== trip.expectedStage ||
    next?.stageId !== trip.expectedStage
  )
    throw new Error(`Changes did not return to ${trip.expectedStage}`)
  return { at, next }
}

export function checkReturn(run: ResolvedFactoryRun, trip: ReturnTrip, digest: string | null) {
  const { at, next } = checkEdge(run, trip)
  const now = run.attempts.find((a) => a.attemptId === run.executingAttemptId)
  if (
    !now ||
    now.stageId !== trip.stop ||
    run.attempts.indexOf(now) <= at ||
    !digest ||
    digest === trip.digest
  )
    throw new Error("The last stop did not return with a redrawn page")
  return { attempt: now.attemptId, stage: next.stageId, digest }
}

// Use Code's own parser. Working patches quote both paths even for simple ASCII names.
function addedLines(patch: string, path: string) {
  const file = parseReviewPatch(parsePatchFiles, patch)
    .flatMap((entry) => entry.files)
    .find((file) => file.name === path)
  if (!file) throw new Error(`Code has no matching patch for ${path}`)
  return file.hunks.flatMap((hunk) =>
    hunk.hunkContent.flatMap((block) => {
      if (block.type !== "change") return []
      const start = block.additionLineIndex
      return file.additionLines
        .slice(start, start + block.additions)
        .map((text, index) => ({
          line: hunk.additionStart + start - hunk.additionLineIndex + index,
          text: text.trimEnd(),
        }))
        .filter((entry) => entry.text.trim())
    }),
  )
}

async function addedLine(api: FixtureApi, path: string) {
  const { walkthrough } = (await (await api(`${path}/walkthrough`)).json()) as {
    walkthrough: Walkthrough
  }
  const range = walkthrough.changeScope?.range
  const files = codeChange(walkthrough).files
  const candidates = []
  for (const file of files) {
    const stamp = findingFileStamp(file)
    if (
      !stamp ||
      !file.stamp ||
      !/\.(?:[cm]?[jt]sx?|sql|py|html|css)$/.test(file.path) ||
      /(?:^|\/)tests?\/|\.(?:test|spec)\./.test(file.path)
    )
      continue
    const diff = await readDiffPages(
      async (cursor, signal) => {
        const query = new URLSearchParams({ path: file.path })
        if (range) query.set("checked", range)
        if (cursor.after) query.set("after", cursor.after)
        if (cursor.revision) query.set("revision", cursor.revision)
        return (await (await api(`${path}/changes/file?${query}`, { signal })).json()) as DiffPage
      },
      { revision: file.stamp },
    )
    for (const { text, line } of addedLines(diff, file.path)) {
      candidates.push({ anchor: { file: file.path, side: "new" as const, line, stamp }, text })
    }
  }
  const chosen =
    candidates.find(({ text }) => /\b(return|if|where|update|select)\b/i.test(text)) ??
    candidates[0]
  if (!chosen)
    throw new Error(
      `Code has no stamped source addition among ${files.map((f) => f.path).join(", ")}`,
    )
  return chosen
}

async function heldLine(
  api: FixtureApi,
  path: string,
  stop: string,
  add: Awaited<ReturnType<typeof addedLine>> & { remark: string },
) {
  const { file: id, line } = add.anchor
  const saved = await api(`${path}/comments/build`, {
    method: "POST",
    body: JSON.stringify({
      kind: "diff",
      id,
      line,
      quote: add.text,
      remark: add.remark,
      hold: true,
    }),
  })
  const { comment } = (await saved.json()) as { comment?: Comment }
  if (
    !saved.ok ||
    !comment?.id ||
    comment.stop !== stop ||
    comment.delivered ||
    comment.build?.kind !== "diff" ||
    comment.build.id !== id ||
    comment.build.line !== line ||
    comment.remark !== add.remark
  )
    throw new Error("The stage did not hold the comment on the selected line")
  return comment
}

export async function sendComments(
  api: FixtureApi,
  id: string,
  comments: Comment[],
  file: string,
  spot: ArtifactAnchor,
  remark: string,
  stageStop?: string,
) {
  const path = `/api/tasks/${encodeURIComponent(id)}`
  const line = await addedLine(api, path)
  const page = await api(`${path}/artifacts/${encodeURIComponent(file)}/comments`, {
    method: "POST",
    body: JSON.stringify({ remark, spot }),
  })
  const pageComment = ((await page.json()) as { comment?: Comment }).comment
  if (
    !page.ok ||
    !pageComment?.id ||
    pageComment.doc !== file ||
    !pageComment.spot ||
    pageComment.delivered
  )
    throw new Error("The page comment was not saved as a draft")
  const add = {
    ...line,
    ask: "change" as const,
    remark:
      "Show the boundary case for this line in the result, with the input and expected output.",
  }
  if (stageStop) return { pageComment, codeComment: await heldLine(api, path, stageStop, add) }
  const saved = await api(`${path}/comments`, {
    method: "PUT",
    body: JSON.stringify({ doc: "final", comments: lineDraftsAfter({ comments }, { add }) }),
  })
  const codeComment = ((await saved.json()) as { comments?: Comment[] }).comments?.find(
    (c) =>
      c.remark === add.remark &&
      c.anchor?.file === line.anchor.file &&
      c.anchor.line === line.anchor.line &&
      c.anchor.stamp === line.anchor.stamp &&
      !c.delivered,
  )
  if (!saved.ok || !codeComment?.id)
    throw new Error("The code comment was not saved on the selected line")
  return { pageComment, codeComment }
}
