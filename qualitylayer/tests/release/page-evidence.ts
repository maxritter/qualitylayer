import {
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from "node:fs"
import { basename, dirname, join, resolve } from "node:path"
import { filledStopPage } from "../../src/core/stop/fill.ts"
import { lineOf } from "../../src/core/stop/markdown-inline.ts"
import { isHeading } from "../../src/core/stop/markdown-nodes.ts"
import { stopPageName } from "../../src/core/stop/names.ts"
import { readStopPage } from "../../src/core/stop/page.ts"
import { attrOf, elementsOf } from "../../src/core/stop/splice.ts"
import { hasResults, type Stop } from "../../src/core/stop/stops.ts"
import type { StopView } from "../../src/core/stop/types.ts"
import type { Task } from "../../src/core/task/store.ts"
import type { Ctx } from "../../src/ctx.ts"
import { type AppAddress, captureStop, type StopPictures } from "./page-capture.ts"
import {
  ERRORS,
  firstJudge,
  type JudgeRead,
  KEPT,
  reviewerBegan,
  SAID,
  versionAtJudge,
} from "./page-judge.ts"

export function reportLocation(value: string) {
  const path = resolve(value)
  const json = path.endsWith(".json")
  const dir = json ? dirname(path) : path
  mkdirSync(dir, { recursive: true })
  return {
    file: json ? path : join(dir, "report.json"),
    dir,
    prefix: json ? `${basename(path, ".json")}-` : "",
  }
}

export function inspectPage(html: string) {
  const elements = elementsOf(html)
  const proof = elements.filter(
    (el) => el.tagName === "section" && attrOf(el, "data-ql-proof") !== undefined,
  )
  const emptyProof =
    proof.length === 1 &&
    proof[0]?.childNodes.every((node) => "value" in node && !node.value.trim()) === true
  return {
    bytes: Buffer.byteLength(html),
    sections: elements
      .filter(isHeading)
      .map((el) => lineOf(el.childNodes, "plain"))
      .filter(Boolean),
    emptyProof,
  }
}

export function renderResult(code: number, out: string, err: string) {
  try {
    const reply = JSON.parse(out)
    return {
      clean:
        code === 0 &&
        reply.ok === true &&
        reply.verification === "source and render" &&
        reply.valid === true &&
        reply.findings?.length === 0,
      verification: reply.verification ?? null,
      findings: reply.findings ?? [],
      notes: reply.notes ?? [],
      error: reply.error?.message ?? null,
    }
  } catch {
    return { clean: false, error: (err || out || "No artifact check reply").slice(0, 512) }
  }
}

/** Record invocation, not the later verdict or a mention of the command in model output. */
export function observeJudge(
  root: string,
  binary: string,
  env: Record<string, string>,
  repo = join(root, "repo"),
) {
  const dir = join(root, "observed")
  mkdirSync(dir)
  const quote = (s: string) => `'${s.replaceAll("'", "'\\''")}'`
  writeFileSync(
    join(dir, "qualitylayer"),
    `${[
      "#!/bin/sh",
      // The pages as they are now, with their times: plain shell, which an agent's sandbox lets run.
      "keep() {",
      `  for artifacts in ${quote(repo)}/docs/plans/*/artifacts; do`,
      '    [ -d "$artifacts" ] && [ ! -L "$artifacts" ] || continue',
      '    task=$(/usr/bin/dirname "$artifacts")',
      `    into="$1"${KEPT}/$(/usr/bin/basename "$task")`,
      '    /bin/mkdir -p "$into" && /bin/cp -RPp "$artifacts" "$into/artifacts"',
      `  done >/dev/null 2>>${quote(join(dir, ERRORS))}`,
      "}",
      'if [ "$1" = verify ] && [ "$2" = judge ]; then',
      `  marker=$(/usr/bin/mktemp ${quote(join(dir, "judge.XXXXXXXX"))})`,
      '  [ -n "$marker" ] && keep "$marker"',
      "fi",
      'case "$1:$2:$3" in',
      "  artifact:new:page-*|artifact:check:page-*)",
      '    case "$3" in *[!a-z0-9_-]*) ;;',
      `      *) /usr/bin/mktemp ${quote(dir)}/"$3.$2.XXXXXXXX" >/dev/null ;;`,
      "    esac ;;",
      "esac",
      // A page stood only when its check found nothing, which the answer says and the exit code does not:
      // the answer is kept beside the marker.
      'case "$1:$2:$3" in artifact:check:page-*)',
      `  said=$(/usr/bin/mktemp ${quote(join(dir, "said.XXXXXXXX"))})`,
      `  ${quote(binary)} "$@" >"$said"; code=$?`,
      '  /bin/cat "$said"',
      '  case "$code:$3" in *[!a-z0-9_:-]*) ;;',
      `    0:*) marker=$(/usr/bin/mktemp ${quote(dir)}/"$3.stood.XXXXXXXX")`,
      `      [ -n "$marker" ] && { keep "$marker"; /bin/cp "$said" "$marker"${SAID}; } ;;`,
      "  esac",
      '  /bin/rm -f "$said"',
      "  exit $code ;;",
      "esac",
      `exec ${quote(binary)} "$@"`,
    ].join("\n")}\n`,
    { mode: 0o700 },
  )
  // The installed skill names its absolute side launcher. Instrument only this disposable
  // copy too, forwarding both entry points to the exact same immutable candidate.
  const side = join(root, "home", ".qualitylayer", "bin", "qualitylayer")
  if (existsSync(side)) {
    if (
      realpathSync(side) !==
      join(realpathSync(root), "home", ".qualitylayer", "bin", "qualitylayer")
    )
      throw new Error("The side launcher must belong to this temporary home")
    renameSync(side, join(dir, "original-launcher"))
    linkSync(join(dir, "qualitylayer"), side)
  }
  env.PATH = `${dir}:${env.PATH}`
  return (ctx: Ctx, from: number, slug: string, stop: string) =>
    firstJudge(ctx, dir, from, slug, stop)
}

export type Recorder = {
  app: AppAddress
  ctx: Ctx
  location: ReturnType<typeof reportLocation>
  check: (name: string, slug: string) => Promise<{ code: number; out: string; err: string }>
  judge: (ctx: Ctx, from: number, slug: string, stop: string) => Promise<JudgeRead | null> | null
}

export async function readPage(
  rec: Recorder,
  task: Task,
  id: string,
  view: StopView,
  stop: Stop,
  attempt: {
    startedAt: number
    visit: number
    attemptId: string
    returnStartedAt?: number | undefined
  },
  index: number,
) {
  const name = stopPageName(stop.id)
  const folder = `${rec.location.prefix + String(index).padStart(2, "0")}-${name}`
  const destination = join(rec.location.dir, folder)
  mkdirSync(destination)
  const raw = await readStopPage(rec.ctx, task, stop.id)
  const source = raw ? readFileSync(raw.path, "utf8") : null
  const observedAt = Date.now()
  const checked = raw ? await rec.check(name, task.slug) : null
  const check = checked ? renderResult(checked.code, checked.out, checked.err) : null
  const judge =
    stop.surface === "verify"
      ? await rec.judge(rec.ctx, attempt.startedAt, task.slug, stop.id)
      : null
  const judgeAt = judge?.at ?? null
  const reviewerAt = judge ? await reviewerBegan(rec.ctx, task, judge.at) : null
  const stood = reviewerAt !== null && judge?.checks.some((at) => at < reviewerAt) === true
  const prior =
    judge && raw && raw.drawnAt >= judge.at
      ? await versionAtJudge(
          rec.ctx,
          task,
          stop.id,
          judge,
          attempt.returnStartedAt ?? attempt.startedAt,
        )
      : null
  if (prior) writeFileSync(join(destination, "before-judge.html"), prior)
  const packed = raw ? await filledStopPage(rec.ctx, task, stop) : null
  if (source !== null) writeFileSync(join(destination, "source.html"), source)
  if (packed !== null) writeFileSync(join(destination, `${name}.html`), packed)
  const shots: StopPictures = await captureStop(rec.app, id, view, destination).catch((cause) => ({
    files: [],
    fallback: null,
    errors: [String(cause)],
  }))
  const present = [`${name}.html`, `${name}/index.html`].some((file) =>
    existsSync(join(task.dir, "artifacts", file)),
  )
  const problems = [...shots.errors]
  if (stop.planned && hasResults(task, stop) && view.proof.length === 0)
    problems.push("No proof rows for the approved points")
  if (stop.surface === "plan" && view.proof.length > 0)
    problems.push("Proof rows stand before the build")
  if (stop.surface === "verify" && view.facts?.points?.total !== view.proof.length)
    problems.push("Verify facts do not count the API proof rows")
  if (!view.page && raw) problems.push("A readable artifact was missing from the API")
  if (
    raw?.digest !== view.page?.revision ||
    raw?.file !== view.page?.file ||
    raw?.name !== view.page?.name
  )
    problems.push("Page on disk differs from TaskDetail")
  const after = await readStopPage(rec.ctx, task, stop.id)
  if (raw?.digest !== after?.digest) throw new Error(`${name} changed while it was being read`)
  const fallbackReason = shots.fallback
    ? !present
      ? "missing artifact"
      : !raw
        ? "empty or unreadable artifact"
        : !view.page
          ? "API returned no page"
          : "App showed the document despite an API page"
    : null
  const report = {
    ...view,
    name,
    visit: attempt.visit,
    attemptId: attempt.attemptId,
    stageStartedAt: attempt.startedAt,
    returnStartedAt: attempt.returnStartedAt,
    observedAt,
    file: raw?.file ?? null,
    digest: raw?.digest ?? null,
    drawnAt: raw?.drawnAt ?? null,
    ...(source === null ? { bytes: 0, sections: [], emptyProof: false } : inspectPage(source)),
    check,
    minutesToPage:
      raw && raw.drawnAt >= attempt.startedAt
        ? Math.round((raw.drawnAt - attempt.startedAt) / 600) / 100
        : null,
    judgeAt,
    reviewerAt,
    beforeReviewer: judgeAt === null ? null : !!raw && (raw.drawnAt < judgeAt || !!prior || stood),
    ...(prior ? { reviewedPage: judge?.page } : {}),
    ...(judge?.error ? { judgeError: judge.error } : {}),
    fallback: shots.fallback,
    fallbackReason,
    folder,
    source: raw ? "source.html" : null,
    copy: packed !== null ? `${name}.html` : null,
    screenshots: shots.files,
    problems,
    decision: "pending" as "pending" | "approved" | "sent back",
    approvalDigest: null as string | null,
  }
  return { report, spot: shots.spot }
}
export type PageReport = Awaited<ReturnType<typeof readPage>>["report"]

export function incompleteProof(page: PageReport) {
  return [
    ...(page.facts?.moved ? ["code changed since the recorded pass"] : []),
    ...(page.facts?.points && page.facts.points.proven !== page.facts.points.total
      ? [`${page.facts.points.proven} of ${page.facts.points.total} points proven`]
      : []),
  ]
}

export function pageProblems(page: PageReport) {
  return [
    ...page.problems,
    ...incompleteProof(page),
    ...(!page.file || !page.copy || page.fallback !== false ? ["drawn page unavailable"] : []),
    ...(!page.emptyProof ? ["missing or nonempty proof section"] : []),
    ...(!page.check?.clean ? ["render not clean"] : []),
    ...(page.beforeReviewer === false
      ? [
          `page drawn after the reviewer began${page.judgeError ? ` (keeping it failed: ${page.judgeError})` : ""}`,
        ]
      : []),
    ...(page.screenshots.length !== 2 ? ["incomplete screenshots"] : []),
    ...(page.decision === "pending" ||
    (page.decision === "approved" && (!page.approvalDigest || page.approvalDigest !== page.digest))
      ? ["missing or different approval digest"]
      : []),
  ].map((problem) => `${page.name}: ${problem}`)
}
