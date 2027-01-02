// artifact guide [authoring|review] · artifact new <name> [--purpose "<line>"] [--project] [--wire] [--folder] [--on <artifact>[/<page>[,<page>…]]] ·
// artifact show <name> [--page <page>] [--changed "<line>"] [--open] [--terminal] · artifact keep <name> [--only-here] [--title "<title>"]
// [--purpose "<line>"] · artifact list · artifact check <name> [--page <page>] [--render] · artifact shot <name> [--page <page>] [--query <state-parameters>] [--width <px>] [--theme light|dark]
// [--matrix] [--section <label>] [--views] [--clean] [--out <file>] · artifact comments <name> [resolve <id…|all> [--answer "<line>"]] ·
// artifact tokens <name> [--project] [--page <page>] [--refresh --if-match <revision>] ·
// artifact review <name> [--project] [--page <page>] [--request "<words>"] [--done --report <file>]

import { artifactQuery } from "../../core/app-routes.ts"
import { ownValue } from "../../core/own-value.ts"
import type { Task } from "../../core/task/store.ts"
import { type Ctx, err, type Result } from "../../ctx.ts"
import { canvasCmd } from "./artifact-canvas.ts"
import { USE_IN_PLAN_USAGE } from "./artifact-canvas-plan.ts"
import { checkArtifactCmd } from "./artifact-check.ts"
import { artifactCommentsCmd } from "./artifact-comments-cmd.ts"
import { exportCmd, isAppExport } from "./artifact-export.ts"
import { keepCmd } from "./artifact-keep.ts"
import { ARTIFACT_LIBRARY_USAGE, artifactLibraryCmd } from "./artifact-library.ts"
import { listCmd } from "./artifact-list.ts"
import { newCmd } from "./artifact-new.ts"
import { openCmd } from "./artifact-open.ts"
import { adoptCmd, contextCmd, guideCmd, reviewCmd } from "./artifact-review.ts"
import { revisionCmd } from "./artifact-revision.ts"
import { shareCmd } from "./artifact-share.ts"
import {
  ADOPTION_USAGE,
  type ArtifactFlags,
  badArgs,
  REVIEW_USAGE,
  TOKENS_USAGE,
  type Where,
  whereArtifact,
  withTwinNamed,
} from "./artifact-shared.ts"
import { readArtifactPage, shotCmd } from "./artifact-shot.ts"
import { showCmd } from "./artifact-show.ts"
import { tokensCmd } from "./artifact-tokens.ts"
import { workspaceCmd } from "./artifact-workspace.ts"
import { ARTIFACT_SHARE_USAGE, SHARE_FLAGS } from "./share.ts"
import { parseArgs } from "./shared.ts"

export { readArtifactPage }

const WORKSPACE_SUBS = new Set([
  "inspect",
  "push",
  "pull",
  "import",
  "export",
  "copy",
  "rename",
  "delete",
  "retire",
  "history",
  "compare",
  "join",
  "restore",
  "metadata",
])

const STRICT_FLAGS: Readonly<Record<string, readonly string[]>> = {
  canvas: ["project", "page", "operation", "use-in-plan", "frame", "state", "theme"],
  check: ["project", "page", "render"],
  export: ["project", "page", "out", "format", "all-pages", "state", "section", "comments"],
  share: SHARE_FLAGS,
  inspect: ["project", "page", "revision"],
  keep: ["project", "only-here", "title", "purpose", "to", "pages", "link"],
  list: ["project", "lasting", "name", "compact", "all", "deleted"],
  open: ["project", "page", "section", "query", "browser", "no-open"],
  pull: ["project", "page", "out", "revision"],
  show: ["project", "page", "changed", "open", "terminal"],
}

const NEW_USAGE_LINE =
  'qualitylayer artifact new <name> [--purpose "<line>"] [--task <slug>] [--project] [--wire] [--folder] [--after <artifact>] [--on <artifact>[/<page>[,<page>…]]]'

const SUB_USAGE = {
  canvas:
    "qualitylayer artifact canvas <name> [--page <page>] [--project] [--operation <json>] [--json] · artifact canvas <name> --use-in-plan --frame <frame>",
  guide: "qualitylayer artifact guide [authoring|review]",
  new: [
    NEW_USAGE_LINE,
    '  --purpose "<line>"  One-line purpose written into the page metadata',
    "  --task <slug>       Draft in this task's artifacts/ (default: the task this session is bound to)",
    "  --project           Save under docs/artifacts/ (also the fallback when the session is bound to no task)",
    "  --wire              Start a wireframe for an unresolved layout (two options when <name> ends in -options)",
    "  --folder            Create a multi-file folder artifact (index.html plus local styles, scripts and pages)",
    "  --after <artifact>  The next round of that artifact under a new name: at its first show that one becomes its earlier versions",
    "  --on <artifact>     Draft on a lasting Library artifact (optionally /<page>[,<page>…])",
  ].join("\n"),
  show: 'qualitylayer artifact show <name> [--project] [--task <slug>] [--page <page>] [--changed "<line>"] [--open] [--terminal]',
  open: "qualitylayer artifact open <name> [--project] [--task <slug>] [--page <page>] [--query <state-parameters>] [--section <id-or-label>] [--browser] [--no-open]",
  keep: 'qualitylayer artifact keep <name> [--only-here] [--project] [--to <name>] [--pages <page>[,<page>…]] [--title "<title>"] [--purpose "<line>"] [--link <Claude Design URL>]',
  list: "qualitylayer artifact list [--project] [--task <slug>] [--lasting] [--name <name or title>] [--compact] · artifact list --all [--lasting] [--name <name or title>] (every project) · artifact list --deleted [--all] (Recently deleted, with the command that restores each)",
  check:
    "qualitylayer artifact check <name> [--project] [--task <slug>] [--page <page>] [--render]   (beside a draft of the same name, .qualitylayer/artifacts/<name> is the lasting one)",
  shot: "qualitylayer artifact shot <name> [--page <page>] [--query <state-parameters>] [--width <px>] [--theme light|dark] [--matrix] [--section <label>] [--frame <canvas view> | --revision <history id>] [--views] [--clean] [--out <file>] [--task <slug>] (--views shows every side of a data-ql-view switch in one picture, --clean leaves out data-ql-controls)",
  comments:
    'qualitylayer artifact comments <name> [--task <slug>] [--page <page>] [resolve <id…|all> [--answer "<one line>"]] · artifact comments add <name> [--task <slug>] [--page <page>] [--section <id>] --asked "<the person\'s words>" · artifact comments <name> --resolved · artifact comments <name> reopen|reply <id> --asked "<the person\'s words>" · artifact comments <name> address <id> --revision <saved revision> --note "<what changed>"',
  review: `qualitylayer ${REVIEW_USAGE}`,
  tokens: `qualitylayer ${TOKENS_USAGE}`,
  adopt: `qualitylayer ${ADOPTION_USAGE}`,
  inspect:
    "qualitylayer artifact inspect <name> [--project] [--page <page>] [--revision <history id>]",
  push: "qualitylayer artifact push <name> --from <html> --if-match <revision|0> [--project]",
  pull: "qualitylayer artifact pull <name> --out <html> [--project] [--task <slug>] [--page <page>] [--revision <history id>]",
  import: "qualitylayer artifact import <name> --from <html> --if-match <revision|0> [--project]",
  export:
    "qualitylayer artifact export <name> --out <html> [--project] [--task <slug>] [--page <page>] (the page alone, its diagrams drawn) · artifact export <name> --format html|pdf|png|markdown [--page <page>] [--section <id>] [--state <name>] [--out <file>] · artifact export <name> --format html|pdf|png|markdown --all-pages [--out <file>] (several PNG pages become one .zip; pdf and png need Chrome; a whole artifact as html opens again with open-shared, and --comments adds its open comments)",
  share: ARTIFACT_SHARE_USAGE,
  copy: "qualitylayer artifact copy <name> --to <name> --if-match <revision> [--project]",
  rename: "qualitylayer artifact rename <name> --to <name> --if-match <revision> [--project]",
  delete:
    "qualitylayer artifact delete <name> [--project] [--task <slug>] [--page <page>] [--if-match <revision>] (moves a whole draft to Recently deleted; use folderRevision from inspect for a folder, revision for one page)",
  retire: "qualitylayer artifact retire <name> [--project] [--page <page>] [--if-match <revision>]",
  history:
    "qualitylayer artifact history <name> [--project] [--page <page>] (its versions with number and note, and the revisions in between)",
  compare:
    "qualitylayer artifact compare <name> [--from v1] [--to v3] [--project] [--page <page>] (the sections that differ; by default the last two versions)",
  join: "qualitylayer artifact join <name> <older> [<older>…] [--project] (older artifacts become its earlier versions) · artifact join <name> --undo",
  restore:
    "qualitylayer artifact restore <name> [--project | --task <slug>] [--if-match <deletion-id>] · artifact restore <name> --revision <v2|id> [--if-match <revision|0>] [--project] [--page <page>] (that version again, as the newest one) · artifact restore <name> --undo",
  metadata:
    "qualitylayer artifact metadata <name> [--title <title>] [--purpose <purpose>] --if-match <revision> [--project]",
  library: ARTIFACT_LIBRARY_USAGE,
  context: "qualitylayer artifact context [--project]",
} as const

/** Single source of truth for both `qualitylayer artifact --help` and `bad_args` usage output. */
export const ARTIFACT_FULL_USAGE = [
  SUB_USAGE.guide,
  SUB_USAGE.canvas,
  NEW_USAGE_LINE,
  SUB_USAGE.show,
  SUB_USAGE.open,
  SUB_USAGE.keep,
  SUB_USAGE.list,
  SUB_USAGE.check,
  SUB_USAGE.shot,
  SUB_USAGE.comments,
  SUB_USAGE.review,
  SUB_USAGE.tokens,
  SUB_USAGE.adopt,
  SUB_USAGE.inspect,
  SUB_USAGE.push,
  SUB_USAGE.pull,
  SUB_USAGE.import,
  SUB_USAGE.export,
  SUB_USAGE.share,
  SUB_USAGE.copy,
  SUB_USAGE.rename,
  SUB_USAGE.delete,
  SUB_USAGE.retire,
  SUB_USAGE.history,
  SUB_USAGE.compare,
  SUB_USAGE.join,
  SUB_USAGE.restore,
  SUB_USAGE.metadata,
  SUB_USAGE.library,
  SUB_USAGE.context,
].join("\n  ")

function artifactArgs(args: string[]) {
  return parseArgs(args, [
    "name",
    "operation",
    "purpose",
    "changed",
    "width",
    "theme",
    "section",
    "frame",
    "out",
    "answer",
    "note",
    "from",
    "to",
    "if-match",
    "revision",
    "into",
    "target-revision",
    "title",
    "page",
    "query",
    "asked",
    "request",
    "report",
    "format",
    "state",
    "pages",
    "link",
    "days",
    // `artifact new --on` and `--after` name an artifact.
    ...(args[0] === "new" ? ["on", "after"] : []),
  ])
}

/** Viewing a draft does not start or wake its task. */
export async function artifactWorkflowTask(ctx: Ctx, args: string[]): Promise<Task | null> {
  const { positional, flags } = artifactArgs(args)
  const [sub, target, action] = positional
  if (
    [
      "guide",
      "library",
      "adopt",
      "claude",
      "list",
      "open",
      "context",
      "inspect",
      "pull",
      "export",
      "share",
      "history",
      "compare",
      "shot",
      "check",
    ].includes(sub ?? "")
  )
    return null
  if (
    sub === "comments" &&
    target !== "add" &&
    !["resolve", "reopen", "reply", "address"].includes(action ?? "")
  )
    return null
  if (sub === "canvas" && !flags.operation && !flags["use-in-plan"]) return null
  if (sub === "tokens" && !flags.refresh) return null
  const at = await whereArtifact(ctx, flags.project === true)
  return at.ok ? at.data.task : null
}

/** What `qualitylayer artifact <sub> --help` prints: that subcommand's own usage, the full usage for `artifact --help`, or null for an unknown subcommand. */
export function artifactSubUsage(sub: string | undefined): string | null {
  if (sub === undefined || sub === "--help" || sub === "-h") return ARTIFACT_FULL_USAGE
  if (sub === "canvas")
    return [
      SUB_USAGE.canvas,
      "Read the current canvas and use its revision, frame IDs and source revisions. The canvas of a lasting artifact works the same: no draft is needed.",
      `Make a variation of a view: --operation '{"kind":"fork","from":"<frame>","expected":"<layout revision>","sourceRevision":"<source revision>"}'`,
      `Restyle a variation: edit the page file the reply names, then save it: --operation '{"kind":"save","frame":"<frame>","expected":"<layout revision>","sourceRevision":"<source revision>"}'`,
      `Change one text: --operation '{"kind":"edit","frame":"<frame>","element":"<element>","expected":"<layout revision>","sourceRevision":"<source revision>","text":"<words>"}'`,
      `When the person picks a variation, make it the page (the old page stays in its history): --operation '{"kind":"adopt","frame":"<frame>","expected":"<layout revision>","sourceRevision":"<source revision>"}'`,
      `Take back the last change: --operation '{"kind":"undoLast","expected":"<layout revision>"}'`,
      `Rename a view: --operation '{"kind":"rename","frame":"<frame>","value":"<name>","expected":"<layout revision>"}'. The same shape sets its page, group and theme ("light" or "dark").`,
      `Also, each with the current revisions: remove (frame), place (from), resize (frame, width, height), order (frame, direction "front" or "back"), align (frames, edge "left" or "top"), move (frames, dx, dy: a distance), link (frame, element, target) and style (frame, element, property "text-align" or "margin-top", value).`,
      `Put a note beside the views: --operation '{"kind":"note","expected":"<layout revision>","text":"<one line>"}'`,
      `Use a view in a Plan (Use in Plan in the App): ${USE_IN_PLAN_USAGE}. It saves the view as a fixed selection and replies with the "reference" a Plan names it by.`,
      `Point for Follow: --operation '{"kind":"point","frame":"<frame>","sourceRevision":"<source revision>"}' (the reply's "pointed" names the frame the App accepted)`,
      `Get the file path of an attached image: --operation '{"kind":"reference","frame":"<reference frame>","expected":"<layout revision>"}'`,
    ].join("\n")
  if (!Object.hasOwn(SUB_USAGE, sub)) return null
  return SUB_USAGE[sub as keyof typeof SUB_USAGE]
}

function normalizeQueryFlags(flags: ArtifactFlags): Result<never> | null {
  if (typeof flags.page === "string" && flags.page.includes("?")) {
    if (flags.query !== undefined)
      return badArgs("Use either the page's query or --query, not both")
    const mark = flags.page.indexOf("?")
    flags.query = flags.page.slice(mark + 1)
    flags.page = flags.page.slice(0, mark)
  }
  if (flags.query === undefined) return null
  if (typeof flags.query !== "string") return badArgs("--query needs state parameters")
  const query = artifactQuery(flags.query)
  if (query === null)
    return badArgs(
      "State parameters must fit in 2048 URL characters and contain no raw control characters",
    )
  flags.query = query
  return null
}

function validatePreDispatch(
  ctx: Ctx,
  sub: string | undefined,
  name: string | undefined,
  rest: string[],
  flags: ArtifactFlags,
): Result<never> | null {
  if (sub === "shot" || sub === "open") {
    const badQuery = normalizeQueryFlags(flags)
    if (badQuery !== null) return badQuery
  }
  const strict = ownValue(STRICT_FLAGS, sub)
  if (strict && (rest.length > 0 || Object.keys(flags).some((key) => !strict.includes(key))))
    return badArgs(`usage: ${SUB_USAGE[sub as "check" | "open" | "show"]}`)
  if (sub === undefined || (!["list", "context"].includes(sub) && name === undefined))
    return badArgs(`usage:\n  ${ARTIFACT_FULL_USAGE}`)
  // `--task` (read by run() before this point) names the task's drafts; `--project` names the project's.
  if (
    ctx.invocationTask !== undefined &&
    flags.project === true &&
    [
      "open",
      "show",
      "check",
      "list",
      "review",
      "delete",
      "retire",
      "restore",
      "copy",
      "inspect",
      "canvas",
      "comments",
    ].includes(sub)
  )
    return badArgs(
      `artifact ${sub}: --task selects a task's drafts and --project the project's; use one of them`,
    )
  return null
}

function dispatchArtifactSub(
  ctx: Ctx,
  at: Where,
  input: { sub: string; name: string; rest: string[]; flags: ArtifactFlags },
): Promise<Result<unknown>> | Result<unknown> {
  const { sub, name, rest, flags } = input
  if (sub === "check") return checkArtifactCmd(ctx, at, name, flags)
  if (sub === "export" && isAppExport(flags)) return exportCmd(ctx, at, name, flags)
  if (flags.revision !== undefined && (sub === "inspect" || sub === "pull"))
    return revisionCmd(ctx, at, sub, name, flags)
  if (WORKSPACE_SUBS.has(sub)) return workspaceCmd(ctx, at, { sub, name, flags, rest })
  const handlers: Record<string, () => Promise<Result<unknown>> | Result<unknown>> = {
    canvas: () => canvasCmd(ctx, at, name, flags),
    adopt: () => adoptCmd(ctx, at, name, rest, flags),
    context: () => contextCmd(ctx, at),
    open: () => openCmd(ctx, at, name, flags),
    new: () => newCmd(ctx, at, name, flags),
    share: () => shareCmd(ctx, at, name, flags),
    show: () => showCmd(ctx, at, name, flags),
    keep: () => keepCmd(ctx, at, name, flags),
    list: () => listCmd(ctx, at, flags),
    comments: () => artifactCommentsCmd(ctx, at, name, rest, flags),
    shot: () => shotCmd(ctx, at, name, flags),
    review: () => reviewCmd(ctx, at, name, rest, flags),
    tokens: () =>
      rest.length > 0
        ? badArgs(`usage: qualitylayer ${TOKENS_USAGE}`)
        : tokensCmd(ctx, at, name, flags),
  }
  const handler = ownValue(handlers, sub)
  return handler
    ? handler()
    : err({ code: "bad_args", message: `usage:\n  ${ARTIFACT_FULL_USAGE}` })
}

function dispatchGuide(
  name: string | undefined,
  rest: string[],
  flags: ArtifactFlags,
): Result<unknown> {
  const validTopic = name === undefined || name === "authoring" || name === "review"
  if (!validTopic || rest.length > 0 || Object.keys(flags).length > 0)
    return badArgs("usage: qualitylayer artifact guide [authoring|review]")
  return guideCmd(name ?? "authoring")
}

export async function artifactCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  if (args[0] === "library") return artifactLibraryCmd(ctx, args.slice(1))
  const { positional, flags } = artifactArgs(args)
  const [sub, target, ...remaining] = positional
  const addingComment = sub === "comments" && target === "add"
  const name = addingComment ? remaining[0] : target
  const rest = addingComment ? ["add", ...remaining.slice(1)] : remaining
  if (sub === "guide") return dispatchGuide(name, rest, flags)
  const bad = validatePreDispatch(ctx, sub, name, rest, flags)
  if (bad !== null) return bad
  const at = await whereArtifact(ctx, flags.project === true)
  if (!at.ok) return at
  const reply = await dispatchArtifactSub(ctx, at.data, {
    sub: sub as string,
    name: name as string,
    rest,
    flags,
  })
  return withTwinNamed(ctx, at.data, { name, flags }, reply)
}
