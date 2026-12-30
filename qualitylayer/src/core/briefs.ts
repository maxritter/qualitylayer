// Briefs for fresh-context helpers. The workflow gets its quality from helpers
// that have not seen the conversation: research, fixes, security and the judge. The CLI composes
// each brief from the task's own files, and each reader gets what its job needs:
// the judge Done means, the Plan, the cards and the recorded checks. Everything else is named as
// readable on demand, never "read in full". The skill stays one generic rule:
// hand the helper its brief file; without helpers, follow `fallback`.

import { randomUUID } from "node:crypto"
import { join } from "node:path"
import { phaseText } from "#workflow"
import type { Ctx } from "../ctx.ts"
import {
  type ArtifactReview,
  artifactCheckHelper,
  artifactReviewBrief as renderArtifactReviewBrief,
} from "./briefs-artifact.ts"
import { briefInvocation, commandSection } from "./briefs-command.ts"
import type { ReaderPackage } from "./build-package.ts"
import { fillNames } from "./docs/names.ts"
import type { FlowStepId } from "./flow.ts"
import { instructionsSection } from "./instructions.ts"
import { writeGeneratedBrief } from "./run/bind.ts"
import type { HelperRole } from "./scaling.ts"
import { isOneStepType } from "./task/kinds.ts"
import type { Task } from "./task/store.ts"

export { type ArtifactReview, artifactCheckHelper }

export async function artifactReviewBriefFor(ctx: Ctx, review: ArtifactReview): Promise<string> {
  return renderArtifactReviewBrief(review, commandSection(await briefInvocation(ctx)))
}

export type Helper = {
  role: HelperRole
  /** The id the helper reports progress under; it names nothing about the task. */
  id?: string
  /** What the person calls the review it does. */
  name?: string
  /** The model to start it on, when the agent's table and the settings name one. */
  model?: string
  /** The reasoning effort, where the agent takes one per helper: medium to build, high to judge. */
  effort?: string
  /** The minutes its brief gives when the review sets them (a first one, a recheck). */
  minutes?: number
  /** The phase instructions perform prerequisite work before this point. */
  when: "start" | "after-draft" | "after-checks"
  /** Give the helper exactly this text; it must not see the conversation. */
  brief: string
  /** The brief as a file in the task runtime folder, for the agent to hand on by path. */
  brief_file?: string
  /** What the session does itself when the agent cannot start a helper. */
  fallback: string
}

export type FiledHelper = Omit<Helper, "brief"> & { brief_file: string }

/** The step a helper works in, whose filed instructions its brief names. */
const ROLE_STEP: Partial<Record<HelperRole, FlowStepId>> = {
  research: "plan",
  "plan-review": "plan",
  "artifact-check": "plan",
  security: "verify",
  judge: "verify",
  "stage-review": "verify",
}

/**
 * Each helper's brief written to `briefs/<id>.md` in the task runtime folder and named by
 * `brief_file`, so the agent hands a helper a path instead of copying a long text. A helper
 * without an id still gets a file; it has no progress id.
 */
export async function withBriefFiles(
  ctx: Ctx,
  task: Task,
  helpers: Helper[],
): Promise<FiledHelper[]> {
  const dir = ctx.managedBriefsDir ?? join(task.runtimeDir, "briefs")
  const command = commandSection(await briefInvocation(ctx))
  return Promise.all(
    helpers.map(async (helper) => {
      await ctx.fs.mkdir(dir)
      const file = join(dir, `${helper.id ?? salt(ctx)}.md`)
      const step = ROLE_STEP[helper.role]
      const instructions =
        step === undefined || isOneStepType(task.type)
          ? null
          : await instructionsSection(ctx, task, step)
      // A brief that names no other command needs no word on how to run one.
      const how = /`qualitylayer \w/.test(helper.brief) ? [command] : []
      // Every pre-filed brief (Security, research, artifact checks) gets the record names filled here.
      await writeGeneratedBrief(
        ctx,
        file,
        fillNames(
          [...how, helper.brief, ...(instructions === null ? [] : [instructions])].join("\n\n"),
        ),
      )
      const { brief: _brief, ...reply } = helper
      return {
        ...reply,
        brief_file: file,
        fallback: `${helper.fallback}\n\nRead \`${file}\` in full and follow it.`,
      }
    }),
  )
}

export const briefText = (key: string) => phaseText(key) ?? ""
/** Minutes a helper is told it has, by role; the App never shows them. */
export const BUDGET_MINUTES = {
  research: 8,
  "plan-review": 10,
  "artifact-check": 8,
  judge: 10,
  security: 10,
  "stage-review": 10,
} as const

/** The minutes a helper of this role is told it has. */
export function helperMinutes(role: HelperRole, minutes?: number): number {
  return minutes ?? BUDGET_MINUTES[role]
}

/** A short random id for a helper's progress lines. */
export const salt = (ctx: Ctx) =>
  `${ctx.clock.now().toString(36).slice(-5)}${randomUUID().slice(0, 8)}`

/** The last line of a helper that reports progress, so the App stops showing it as running. */
const FINISHED = (id: string, taskSlug?: string) =>
  `Your last command is \`qualitylayer progress done --agent ${id}${taskSlug ? ` --task ${taskSlug}` : ""}\`.`

/** The progress section every helper with an id ends with. */
export const briefProgressSection = (id: string, what: string, taskSlug?: string) =>
  `## Progress\n\nAs you start ${what}, run ` +
  `\`qualitylayer progress "<what you do now, under 60 characters>" --agent ${id}${taskSlug ? ` --task ${taskSlug}` : ""}\`. ${FINISHED(id, taskSlug)}`
/** The one rule every helper carries about messages: the session reads only the final report. */
const MESSAGES =
  "- Messages: none while you work; your last message is your report. What you can neither write nor " +
  "run here goes into it word for word, and the session records it."

/** The rules every helper carries about temporary files, processes and messages, as list items. */
export const TEMP_FILES = [
  "- Temporary files: `mktemp -d` or your scratch folder. Delete only by a literal path or a guarded " +
    // biome-ignore lint/suspicious/noTemplateCurlyInString: shell syntax the helper copies, not a placeholder
    'variable: `rm -rf "${dir:?}"`, never `rm -rf $DIR/x`.',
  "- Processes: note the id of every process you start and stop only those, by their literal ids; " +
    "other sessions run here, so never by name or pattern (`pkill`, `killall`, `pgrep`). " +
    "No command may wait for input (`< /dev/null` or a non-interactive flag); bound every test or server command " +
    "with a hard timeout, start a server with its stdio redirected (`< /dev/null >/tmp/<name>.log 2>&1`), and stop " +
    "every server you started on exit or failure, so a leaked handle never hangs your turn.",
  MESSAGES,
].join("\n")

/** For the helpers that change code: an edit the person can review as a diff, never a shell patch. */
const FILE_TOOLS =
  "- Editing: only with your agent's file tools (Edit and Write in Claude Code, apply_patch in Codex), " +
  "never sed, awk, a heredoc or a one-off script; when an edit fails, read the file again and retry."

/** A helper that records does not move the build: `next` is the session's, and it reads the record. */
const NEVER_NEXT =
  "- The session moves the build on, after your report: never run `qualitylayer next`, " +
  "`qualitylayer gate` or any command that does."

const RESTARTED =
  "- If an earlier run of this brief stopped before recording anything, run every step " +
  "yourself: nothing it left counts."

/**
 * The one `## Rules` section of a brief: temporary files, processes and messages for every helper,
 * and, by role, how it edits, that `next` is not its to run, and what a restart means.
 */
export function briefRules({
  edit = false,
  next = false,
  restart = false,
}: {
  edit?: boolean
  next?: boolean
  restart?: boolean
} = {}): string {
  return [
    "## Rules",
    "",
    TEMP_FILES,
    ...(edit ? [FILE_TOOLS] : []),
    ...(next ? [NEVER_NEXT] : []),
    ...(restart ? [RESTARTED] : []),
  ].join("\n")
}
function fileList(paths: string[]): string {
  return paths.map((p) => `- \`${p}\``).join("\n")
}

const FOR_AGENTS =
  "Files under `agents/` are for agents: they change nothing agreed, and where one differs from its step file the step file wins."

/** What a reader reads first, and what it may open when its job needs it. */
export function briefDocuments(pkg: ReaderPackage): string[] {
  const forAgents = [...pkg.read, ...pkg.onDemand].some((path) => /[\\/]agents[\\/]/.test(path))
  return [
    ...(pkg.read.length > 0 ? [`## Your documents\n\n${fileList(pkg.read)}`] : []),
    ...(pkg.onDemand.length > 0 ? [`## Read on demand\n\n${fileList(pkg.onDemand)}`] : []),
    ...(forAgents ? [FOR_AGENTS] : []),
  ]
}
