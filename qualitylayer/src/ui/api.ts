import { call } from "./http.ts"

export { ApiError } from "./http.ts"

import type { ReviewCandidateInput, ReviewCandidateState } from "../core/review-candidate.ts"
// The browser side of the localhost API. A browser is signed in by a session cookie (set through a
// pairing link, see server/sessions.ts) and sends it with every call; the page never holds a key.

import type { AgentHealth } from "../core/agents/health-types.ts"
import type { FoundProject } from "../core/agents/history.ts"
import type { NativeAgent } from "../core/agents/ids.ts"
import type { AgentSetupState } from "../core/agents/setup.ts"
import type { SubagentModels } from "../core/agents/subagent-model.ts"
import type { Artifact, DraftOn } from "../core/artifact/format.ts"
import type { Config, Editor } from "../core/config-values.ts"
import type { TaskCost } from "../core/cost/index.ts"
import type { Usage, UsagePeriod } from "../core/cost/usage.ts"
import type { ExportFile, ExportInput } from "../core/export/types.ts"
import type { Diagnostics } from "../core/feedback/words.ts"
import type { BuildAnchor, Comment } from "../core/gate/comments.ts"
import type { StartRecord } from "../core/handoff/start-values.ts"
import type { RepairReport } from "../core/install/install.ts"
import type { IntegrationHealth } from "../core/install/integration.ts"
import type { AnswerKind } from "../core/items.ts"
import type { LicenceStatus } from "../core/licensing-client/contract.ts"
import type { Need } from "../core/need/need.ts"
import type { ReviewFileSource, SourceRequest } from "../core/review/file-source.ts"
import type { AnotherRun, LineFinding } from "../core/review/findings.ts"
import type { PullRequestView } from "../core/review/summary.ts"
import type { ReviewAction } from "../core/review/threads.ts"
import type { SessionsView, StopOutcome } from "../core/run/sessions-view.ts"
import type { ServerPortView } from "../core/server-port.ts"
import type { LandingState } from "../core/ship/landing.ts"
import type { LandingDiff } from "../core/ship/landing-diff.ts"
import type { PullRequestLife } from "../core/ship/pr-life.ts"
import type { PrFix } from "../core/ship/pr-words.ts"
import type { PublishInput, PublishStep, StepResult } from "../core/ship/publish.ts"
import type { PublishFacts } from "../core/ship/publish-facts.ts"
import type { AnswerChange } from "../core/task/question.ts"
import type { Intake } from "../core/task-flow.ts"
import type { ToolsStatus } from "../core/tools-status.ts"
import type { Release } from "../core/update/notes.ts"
import type { UpdateInfo } from "../core/update/state.ts"
import type { Viewing } from "../core/viewing.ts"
import type { ValidationError } from "../ctx.ts"
import type { HomeFacts } from "../interaction/contracts.ts"
import type { MemoryApi } from "../memory-contracts.ts"
import type {
  TaskChanges as Changes,
  DocEntry,
  Evidence,
  HomeQuestion,
  ImplementOption,
  Project,
  TaskDetail,
  TaskSummary,
} from "../server/api.ts"
import type { TaskArtifacts } from "../server/artifacts.ts"
import type { AutomationsReply, AutomationView, DeliveryView } from "../server/automations.ts"
import type { DocSections } from "../server/doc-sections-split.ts"
import type { ProjectFolder } from "../server/projects.ts"
import type { ReviewedCode } from "../server/reviewed-code.ts"
import type { SetupState } from "../server/setup.ts"
import type { WakeOutcome } from "../server/task-wake.ts"
import type { AgentHistoryApi } from "./agent-history-api.ts"
import { artifactApi, artifactThumbUrl } from "./api-artifacts.ts"
import { activateLicence, automationsApi, interactionApi, memoryApi } from "./api-endpoints.ts"
import { type Machine, readMachines } from "./machines/machines-api.ts"
import { type DiffPage, type DiffReadOptions, readDiffPages } from "./review-workspace/read-diff.ts"
import { noticeTaskDisposition, type TaskDispositionTarget } from "./task-disposition.ts"
import { answerBody } from "./turn/answer-body.ts"

export { interactionApi, type SetupApi, setupApi } from "./api-endpoints.ts"
export { artifactThumbUrl }

/** What recording a decision answered: `sent` answers and comments went to the agent; `turned` when an approval became changes. */
export type GateResult = {
  target: string
  decision: string
  sent?: number
  turned?: true
  /** The final approval with "Approve and open a pull request": the pull request, or why it was not opened. */
  pr?: PullRequestView
  prError?: string
  /** The comments on lines left open at the approval, posted to the pull request as notes. */
  prNotes?: { posted: number; error?: string }
  /** Delivery status of the Plan/Verify wake or handover coordinator. */
  wake?: {
    status: string
    runId?: string
    mode?: string
    wakeId?: string
    handover?: "continue" | "fresh" | "manual"
    sessionId?: string
    canTakeOverInApp?: boolean
    copyCommand?: string
  }
}

export type {
  Artifact,
  Changes,
  Comment,
  Config,
  Diagnostics,
  Evidence,
  HomeQuestion,
  ImplementOption,
  Project,
  Release,
  SetupState,
  SubagentModels,
  TaskArtifacts,
  TaskCost,
  TaskDetail,
  TaskSummary,
  UpdateInfo,
  ValidationError,
}

/** What the QualityLayer home holds on disk, with where it is; `partial` when the walk stopped at its budget. */
export type DiskUse = { bytes: number; partial: boolean; path: string }

/** The licence as the CLI reports it, from `/api/licence`. A page may know only part of it. */
export type Licence = Partial<Omit<LicenceStatus, "state">> & { state?: string }

/** The running version and the name the person set, from `/api/identity`. */
export type Identity = {
  version?: string
  /** What the person is called: the name they set in Settings. */
  name?: string
}

export type { DocSections } from "../server/doc-sections-split.ts"

export type DocPayload = {
  name: string
  markdown: string
  validation: { valid: boolean; errors: ValidationError[] }
}

export type FindResult = {
  id: string
  task: string
  title: string
  projectName: string
  status: string
  match?: string
  readonly: boolean
}

const enc = encodeURIComponent

/** Where an artifact belongs: a task, or a project for an artifact outside any task. */
export type ArtifactWhere = { scope: "task" | "project"; id: string }

/** What Keep as a lasting artifact sends: the artifact's name, what it shows, where it lives and what to keep. */
export type KeepRequest = {
  name: string
  title: string
  purpose: string
  where: "repository" | "mac"
  /** A Claude Design link (https), stored with an artifact kept in the repository. */
  claudeDesign?: string
  pages?: string[]
  /** A task's draft, or an artifact only on this computer. */
  from: { task: string; draft: string } | { personal: string }
}

/** What New artifact sends: the artifact's name (lower-case, dashes), its title and what it shows. */
export type NewArtifactRequest = { name: string; title: string; purpose: string; checkout?: string }

/** What Fold in sends: the draft, the pages to fold in, and whether to go on over a blocking conflict. */
export type FoldRequest = {
  draft: string
  pages: string[]
  force?: boolean
}

/**
 * What Draft on sends: the lasting artifact, one of its pages (absent: all of them), and the name the
 * copy takes (`as`). With `draft` instead of `as`, nothing is copied: the task's draft of that name is
 * recorded as a draft on the artifact, and `page` is the name it takes there.
 */
export type DraftOnRequest = {
  artifact: string
  project?: string
  page?: string
  as?: string
  draft?: string
}

/** The draft that was made: its name, its entry page's file, what it drafts on and the files copied. */
export type DraftedOn = {
  draft: string
  file: string
  draftOn: DraftOn
  copied: string[]
}

export type {
  BrokenArtifact,
  DraftOn,
  KeepResult,
  LastingArtifact,
  ProjectArtifacts,
} from "../core/artifact/format.ts"

async function readFileDiff(
  id: string,
  path: string,
  options: DiffReadOptions & { checked?: string; since?: string } = {},
): Promise<string> {
  return readDiffPages(({ after, revision }, signal) => {
    const query = new URLSearchParams({
      path,
      ...(after ? { after } : {}),
      ...(revision ? { revision } : {}),
      ...(options.checked ? { checked: options.checked } : {}),
      ...(options.since ? { since: options.since } : {}),
    })
    return call<DiffPage>(`/api/tasks/${enc(id)}/changes/file?${query}`, { signal })
  }, options)
}

export type { AutomationsReply, AutomationView, DeliveryView }

/** What the form of Settings › Automations sends: where, which events and projects, and a URL's signing secret. */
export type AutomationDraft = {
  kind: "url" | "command"
  target: string
  events: "all" | string[]
  /** Project ids, or "all". */
  projects: "all" | string[]
  /** A URL's secret, made in the form so it can be shown before Save; the server makes one when absent. */
  secret?: string
}

/** What a change sends: any of the draft's parts, and on or off. */
export type AutomationPatch = Partial<Omit<AutomationDraft, "secret">> & { on?: boolean }

/** What a test send answers: the result is what came back, never a failed call. */
export type AutomationTest = {
  event: string
  delivery: string
  result: string
  delivered: boolean
  output?: string
}

/** Settings › Automations: the same changes `qualitylayer automations` makes. */
export type AutomationsApi = {
  list: () => Promise<AutomationsReply>
  /** The newest tries (10), of one automation or all. */
  deliveries: (automation?: string) => Promise<DeliveryView[]>
  add: (draft: AutomationDraft) => Promise<AutomationView>
  change: (id: string, patch: AutomationPatch) => Promise<AutomationView>
  remove: (id: string) => Promise<void>
  /** Send the sample event to a saved automation. */
  test: (id: string) => Promise<AutomationTest>
  /** Send the sample event to a target the form has not saved yet. */
  testDraft: (
    draft: Pick<AutomationDraft, "kind" | "target" | "secret"> &
      Partial<Pick<AutomationDraft, "projects">>,
  ) => Promise<AutomationTest>
  /** A URL's signing secret, whole. */
  secret: (id: string) => Promise<string>
}

export const api = {
  reviewCandidates: (id: string) =>
    call<ReviewCandidateState>(`/api/tasks/${enc(id)}/review-candidate`),
  selectReviewCandidate: (id: string, input: ReviewCandidateInput) =>
    call<ReviewCandidateState>(`/api/tasks/${enc(id)}/review-candidate`, {
      method: "POST",
      body: JSON.stringify(input),
    }),
  factoryRecover: (
    id: string,
    input: {
      expectedRevision: number
      inputId: string
      attemptId: string
      action: "retry-stage" | "back"
    },
  ) =>
    call<{ ok: true }>(`/api/tasks/${enc(id)}/factory-recover`, {
      method: "POST",
      body: JSON.stringify(input),
    }),
  factoryGate: (
    id: string,
    input: {
      expectedRevision: number
      inputId: string
      gateKey: import("../factory-contracts.ts").GateKey
      decision: "approved" | "changes-requested"
      remark?: string
      /** The version of the stop's page on the screen, null without one; another one there by now is a conflict. */
      pageDigest?: string | null
    },
  ) =>
    call<{
      ok: true
      applied: boolean
      duplicate: boolean
      run: import("../factory-contracts.ts").ResolvedFactoryRun
    }>(`/api/tasks/${enc(id)}/factory-gate`, {
      method: "POST",
      body: JSON.stringify(input),
    }),
  factoryPublish: (
    id: string,
    input: {
      expectedRevision: number
      inputId: string
      attemptId: string
      gateId: string
      approvedHeadDigest: string
      outcome: "declined"
    },
  ) =>
    call<{
      ok: true
      applied: boolean
      duplicate: boolean
      run: import("../factory-contracts.ts").ResolvedFactoryRun
    }>(`/api/tasks/${enc(id)}/factory-publish`, {
      method: "POST",
      body: JSON.stringify(input),
    }),
  exportFile: (input: ExportInput, signal?: AbortSignal) =>
    call<ExportFile>("/api/export", { method: "POST", body: JSON.stringify(input), signal }),
  get memory(): MemoryApi {
    return memoryApi
  },
  get automations(): AutomationsApi {
    return automationsApi
  },
  projects: () => call<{ projects: Project[] }>("/api/projects").then((r) => r.projects),
  pickProjectFolder: (path?: string, signal?: AbortSignal) =>
    call<import("../server/projects.ts").FolderPick>("/api/projects/folders/pick", {
      method: "POST",
      body: JSON.stringify({ path }),
      signal,
    }),
  projectFolder: (path?: string) =>
    call<ProjectFolder>(`/api/projects/folders${path ? `?path=${enc(path)}` : ""}`),
  projectFolders: () =>
    call<import("../server/projects.ts").KnownProjectFolders>("/api/projects/folders/known"),
  chooseProjectFolder: (path: string, initialize = false) =>
    call<{ project: Project; path: string }>("/api/projects/folders", {
      method: "POST",
      body: JSON.stringify({ path, initialize }),
    }),
  /** The repositories the person's coding agents worked in lately, for Setup's "Your projects". */
  foundProjects: () =>
    call<{ projects: FoundProject[] }>("/api/projects/folders/found").then((r) => r.projects),
  tasks: () => call<{ tasks: TaskSummary[] }>("/api/tasks").then((r) => r.tasks),
  task: (id: string, signal?: AbortSignal) =>
    call<{ task: TaskDetail }>(`/api/tasks/${enc(id)}`, { signal }).then((r) => r.task),
  doc: (id: string, name: string, signal?: AbortSignal) =>
    call<DocPayload>(`/api/tasks/${enc(id)}/doc/${enc(name)}`, { signal }),
  planRevisions: (id: string, signal?: AbortSignal) =>
    call<{ revisions: import("../core/task/plan-revisions.ts").PlanRevisionHistory }>(
      `/api/tasks/${enc(id)}/plan-revisions`,
      { signal },
    ).then((r) => r.revisions),
  chatPromotion: (id: string) =>
    call<{ allowed: boolean; running: string[] }>(`/api/tasks/${enc(id)}/chat/promote`),
  promoteChat: (id: string, type: "feature" | "bugfix", fromSavedPlan = false) =>
    call<{ task: unknown; then_do: string }>(`/api/tasks/${enc(id)}/chat/promote`, {
      method: "POST",
      body: JSON.stringify({ type, ...(fromSavedPlan ? { fromSavedPlan } : {}) }),
    }),
  /** The same document cut into sections, each with where the step page and the Reader show it. */
  sections: (id: string, name: string) =>
    call<{ sections: DocSections }>(`/api/tasks/${enc(id)}/sections/${enc(name)}`).then(
      (r) => r.sections,
    ),
  /** Guarded text records of this task; registered files also remain in TaskDetail.files. */
  taskRecords: (id: string): Promise<DocEntry[]> =>
    interactionApi
      .taskRoute<{ documents: DocEntry[] }>(id, "docs", "files")
      .then(({ documents }) => documents),
  /** One guarded text record of this task, read-only. */
  record: (id: string, path: string): Promise<string> =>
    interactionApi
      .taskRoute<{ text: string }>(id, "docs", `record?path=${encodeURIComponent(path)}`)
      .then((r) => r.text),
  ...artifactApi,
  evidence: (id: string, name: string) =>
    call<{ evidence: Evidence }>(`/api/tasks/${enc(id)}/evidence/${enc(name)}`).then(
      (r) => r.evidence,
    ),
  cost: (id: string) => call<{ cost: TaskCost }>(`/api/tasks/${enc(id)}/cost`).then((r) => r.cost),
  homeFacts: (scope: { project: string; agent: string; timezone: string }) =>
    call<{ facts: HomeFacts }>(`/api/interaction/shell/home?${new URLSearchParams(scope)}`).then(
      (r) => r.facts,
    ),
  changes: (id: string, options: { preview?: boolean; signal?: AbortSignal } = {}) =>
    call<{ changes: Changes }>(
      `/api/tasks/${enc(id)}/changes${options.preview === false ? "?preview=0" : ""}`,
      { signal: options.signal },
    ).then((r) => r.changes),
  fileDiff: readFileDiff,
  reviewFileSource: (id: string, request: SourceRequest, checked?: string) =>
    call<ReviewFileSource>(
      `/api/tasks/${enc(id)}/changes/source?${new URLSearchParams({ ...request, ...(checked ? { checked } : {}) })}`,
    ),
  /** The lines a review's drafted comment stands on, as the reviewed commit has them. */
  reviewedCode: (id: string, at: { file: string; line: number; end: number }) =>
    call<ReviewedCode>(
      `/api/tasks/${enc(id)}/reviewed-code?${new URLSearchParams({ path: at.file, line: `${at.line}`, end: `${at.end}` })}`,
    ),
  clearTaskChanges: (id: string) =>
    call<{ cleared: true }>(`/api/tasks/${enc(id)}/changes`, { method: "DELETE" }),
  putComments: (
    id: string,
    doc: string,
    comments: {
      id?: string
      quote: string
      remark: string
      /** A final-gate comment on one line of the diff. */
      anchor?: { file: string; side: "old" | "new"; line: number; stamp?: string }
      /** The item this is about; with `kind`, the answer given to it. */
      item?: string
      kind?: AnswerKind
      /** The item's digest as the page showed it. */
      seen?: string
      /** Where on the item's diagram a comment is pinned. */
      pin?: string
      /** On a line of the diff: a question, a change, or exact replacement lines. */
      ask?: "question" | "change" | "replace"
      replace?: string
    }[],
  ) =>
    call<{ comments: Comment[] }>(`/api/tasks/${enc(id)}/comments`, {
      method: "PUT",
      body: JSON.stringify({ doc, comments }),
    }).then((r) => r.comments),
  /** What the person did with a finding on a line: their change request, or not a problem (a lesson). */
  finding: (
    id: string,
    findingId: string,
    body: { kind: "adopted" | "dismissed"; reason?: string },
  ) =>
    call<{ findings: LineFinding[] }>(`/api/tasks/${enc(id)}/findings/${enc(findingId)}`, {
      method: "POST",
      body: JSON.stringify(body),
    }).then((r) => r.findings),
  /** A review's drafted comment, posted on the pull request as the person, with their own gh. */
  postReviewComment: (id: string) =>
    call<{ url: string }>(`/api/tasks/${enc(id)}/review-post`, { method: "POST" }).then(
      (r) => r.url,
    ),
  /** Ask another reviewer: one file, or the whole change when `file` is null. */
  anotherReview: (id: string, file: string | null) =>
    call<{ run: Omit<AnotherRun, "findings" | "pid"> }>(`/api/tasks/${enc(id)}/another-review`, {
      method: "POST",
      body: JSON.stringify(file !== null ? { file } : {}),
    }).then((r) => r.run),
  /** A question on a line that ended without an answer goes round once more. */
  askAgain: (id: string, commentId: string) =>
    call<{ comments: Comment[] }>(`/api/tasks/${enc(id)}/comments/${enc(commentId)}/ask-again`, {
      method: "POST",
    }).then((r) => r.comments),
  /**
   * A comment on a line of the code, stored on the task and brought to the agent; `wake` says how.
   * With `hold` it waits for the person's decision.
   */
  buildComment: (id: string, anchor: BuildAnchor, remark: string, options: { hold?: true } = {}) =>
    call<{ comment: Comment; wake?: WakeOutcome }>(`/api/tasks/${enc(id)}/comments/build`, {
      method: "POST",
      body: JSON.stringify({ ...anchor, ...options, remark }),
    }),
  /** Words on a passage of a task's document, kept on the task: its agent reads them next. */
  documentComment: (
    id: string,
    comment: Pick<Comment, "doc" | "quote" | "remark" | "section" | "before" | "after">,
    files: readonly File[] = [],
  ) => {
    const form = new FormData()
    form.append("comment", JSON.stringify(comment))
    for (const file of files) form.append("file", file, file.name)
    return call<{ thread: unknown }>(`/api/tasks/${enc(id)}/interaction/docs/thread`, {
      method: "POST",
      body: form,
    })
  },
  /** Say something in the Review: a thread, a reply, resolving it, asking a reviewer again. */
  review: (id: string, action: ReviewAction) =>
    call<{ review: unknown }>(`/api/tasks/${enc(id)}/review`, {
      method: "POST",
      body: JSON.stringify(action),
    }),
  gate: (
    ...args: [
      id: string,
      decision: "approved" | "changes",
      remark?: string,
      gateId?: string,
      /** The final approval's choice: open the pull request, approve only, or the git commands to run yourself. Never a merge. */
      ship?: "pull-request" | "only" | "commands",
      options?: {
        revision?: string
        /** The version of the stop's page on the screen (`seenAtGate`). */
        pageDigest?: string | null
        force?: boolean
        handover?: "continue" | "fresh" | "manual"
      },
    ]
  ) => {
    const [id, decision, remark, gateId, ship, options] = args
    return call<GateResult>(`/api/tasks/${enc(id)}/gate`, {
      method: "POST",
      body: JSON.stringify({
        decision,
        remark,
        gateId,
        ...(options?.revision !== undefined ? { revision: options.revision } : {}),
        ...(options?.pageDigest !== undefined ? { pageDigest: options.pageDigest } : {}),
        ...(options?.force === true ? { force: true } : {}),
        ...(options?.handover !== undefined ? { handover: options.handover } : {}),
        ...(ship !== undefined ? { ship } : {}),
      }),
    })
  },
  wakeTask: (id: string) =>
    call<{
      wake: {
        status: string
        mode?: string
        runId?: string
        copyCommand?: string
      }
    }>(`/api/tasks/${enc(id)}/wake`, {
      method: "POST",
      body: JSON.stringify({}),
    }),
  wakeReview: (id: string) =>
    call<{ wake: unknown }>(`/api/tasks/${enc(id)}/wake-review`, {
      method: "POST",
      body: JSON.stringify({}),
    }),
  /**
   * Answer an item of the running build at once: Fine or Ask why on a choice it made, Add or Skip it on
   * an addition to the Plan, how to go on after a stop (`note` is the hint, or the change to the Plan).
   */
  answerItem: (
    id: string,
    body: { item: string; kind: AnswerKind; note?: string; gateId?: string },
  ) =>
    call<{ answered: AnswerKind }>(`/api/tasks/${enc(id)}/items/answer`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  /** Answer the question card: a choice (its index), own words, Tell me more, or Not sure. Sent at once. */
  answerQuestion: (
    id: string,
    body: { revision?: string } & (
      | { id: string; choice: number }
      | { id: string; choices: number[] }
      | { id: string; text: string }
      | { id: string; more: { request: string } }
      | { id: string; unsure: true }
    ),
    files: readonly File[] = [],
  ) =>
    call<{ answered?: unknown; more?: unknown }>(`/api/tasks/${enc(id)}/question/answer`, {
      method: "POST",
      body: answerBody(body, files),
    }),
  /** The questions asked on the home page: a taskless Home or team ask. */
  homeQuestions: () =>
    call<{ questions: HomeQuestion[] }>("/api/home-questions").then((r) => r.questions),
  /** Answer, cancel or change the home page's question of a project. */
  homeQuestion: (project: string, action: "answer" | "cancel" | "change", body: unknown) =>
    call<{ answered?: unknown }>(`/api/projects/${enc(project)}/question/${action}`, {
      method: "POST",
      body: JSON.stringify(body ?? {}),
    }),
  /** Cancel on Tell me more. */
  cancelMore: (id: string) =>
    call<{ question: unknown }>(`/api/tasks/${enc(id)}/question/cancel`, { method: "POST" }),
  /** Change on a receipt: correct the answer to question `number`; `choices` is a several-answer question's whole set. */
  changeAnswer: (id: string, body: AnswerChange, files: readonly File[] = []) =>
    call<{ answered: unknown }>(`/api/tasks/${enc(id)}/question/change`, {
      method: "POST",
      body: answerBody(body, files),
    }),
  /** "Done, it's set" for a need of the build, with an optional note that is never a key. */
  needSet: (id: string, need: string, note: string) =>
    call<{ need: Need }>(`/api/tasks/${enc(id)}/needs/${enc(need)}/set`, {
      method: "POST",
      body: JSON.stringify({ note }),
    }).then((r) => r.need),
  /** *Push the fix*: the commits the card named go to the place it named, on the person's click. */
  pushFix: (id: string, shown: Pick<PrFix, "head" | "to">) =>
    call<{ pushed: true; branch: string; pullRequest: PullRequestLife | null }>(
      `/api/tasks/${enc(id)}/push`,
      { method: "POST", body: JSON.stringify(shown) },
    ),
  /** *Leave them for now*: what waits on the pull request stops asking until something new comes. */
  leavePullRequest: (id: string) =>
    call<{ left: true; pullRequest: PullRequestLife | null }>(
      `/api/tasks/${enc(id)}/pull-request/leave`,
      { method: "POST" },
    ),
  /** *Hand to agent*: a held review thread or comment (by someone who cannot write to the repository) goes to the agent like any other. */
  handPullRequestThread: (id: string, thread: string) =>
    call<{ handed: true; pullRequest: PullRequestLife | null }>(
      `/api/tasks/${enc(id)}/pull-request/hand`,
      { method: "POST", body: JSON.stringify({ thread }) },
    ),
  /** *Mark as merged*: the person says an approved task's change landed, for a merge git cannot show. */
  markMerged: (id: string, scope?: string) =>
    call<{ landing: LandingState }>(`/api/tasks/${enc(id)}/landing/merged`, {
      method: "POST",
      body: JSON.stringify({ scope }),
    }).then((r) => r.landing),
  /** What the *Create pull request* sheet shows before its click: files, commits, branch, message. */
  publishFacts: (id: string) => call<PublishFacts>(`/api/tasks/${enc(id)}/publish`),
  /** One step of the sheet's click: `commit`, `push` or `create`; each answers what it did, or why not. */
  publishStep: (id: string, step: PublishStep, input: PublishInput) =>
    call<{ result: StepResult }>(`/api/tasks/${enc(id)}/publish`, {
      method: "POST",
      body: JSON.stringify({ ...input, step }),
    }).then((r) => r.result),
  /** What changed since the approval, from git: the files and the patch the person looks at before *Approve change*. */
  landingDiff: (id: string) =>
    call<LandingDiff & { from: string; to: string }>(`/api/tasks/${enc(id)}/landing/diff`),
  /** *Approve change*: the person approves the branch head `sha`, made after the approval. */
  approveChange: (id: string, sha: string, scope?: string) =>
    call<{ landing: LandingState }>(`/api/tasks/${enc(id)}/landing/approve-change`, {
      method: "POST",
      body: JSON.stringify({ sha, scope }),
    }).then((r) => r.landing),
  /** The start the person copied: the build's workers run at its effort. */
  /** Build in that session: approve the Plan and choose the planner waiting in the person's terminal. */
  buildHere: (
    id: string,
    body: {
      gateId?: string
      pageDigest?: string | null
      agent?: string | null
      compact?: boolean
      remark?: string
    },
  ) =>
    call<GateResult>(`/api/tasks/${enc(id)}/build-here`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  start: (id: string, choice: Omit<StartRecord, "at">) =>
    call<{ start: StartRecord }>(`/api/tasks/${enc(id)}/start`, {
      method: "POST",
      body: JSON.stringify(choice),
    }).then((r) => r.start),
  archive: (id: string, archived: boolean) => {
    return call<{ archived: boolean; disposition?: TaskDispositionTarget }>(
      `/api/tasks/${enc(id)}/archive`,
      {
        method: "PUT",
        body: JSON.stringify({ archived }),
      },
    ).then((result) => {
      noticeTaskDisposition(api, id, archived ? "archived" : "restored", result.disposition)
      return result
    })
  },
  /** How the task runs, before the Plan is approved: the one choice, Small change or Full workflow. */
  putProfile: (id: string, profile: "small" | "full") =>
    call<{ intake: Intake | null }>(`/api/tasks/${enc(id)}/profile`, {
      method: "PUT",
      body: JSON.stringify({ profile }),
    }),
  viewing: (id: string, location: Viewing | { clear: true }, closing = false) => {
    const path = `/api/tasks/${enc(id)}/viewing`
    if (
      closing &&
      navigator.sendBeacon?.(
        path,
        new Blob([JSON.stringify(location)], { type: "application/json" }),
      )
    )
      return Promise.resolve()
    return call<unknown>(path, {
      method: "POST",
      body: JSON.stringify(location),
      ...(closing ? { keepalive: true } : {}),
    })
  },
  /** Open a file of the task in the person's editor, or show it in their file manager. */
  openFile: (id: string, file: string, how: "open" | "reveal" | "folder") =>
    call<Record<string, never>>(`/api/tasks/${enc(id)}/open`, {
      method: "POST",
      body: JSON.stringify({ file, how }),
    }).then(() => undefined),
  /** Open a file or folder of the task's checkout (`.` is the checkout) in one of the places Settings lists. */
  openIn: (id: string, editor: Editor, file: string) =>
    call<Record<string, never>>(`/api/tasks/${enc(id)}/open`, {
      method: "POST",
      body: JSON.stringify({ how: "editor", editor, file }),
    }).then(() => undefined),
  deleteTask: (id: string) => {
    return call<{ plan: string | null; disposition?: TaskDispositionTarget }>(
      `/api/tasks/${enc(id)}`,
      { method: "DELETE" },
    ).then((result) => {
      noticeTaskDisposition(api, id, "deleted", result.disposition)
      return result
    })
  },
  find: (q: string) =>
    call<{ results: FindResult[] }>(`/api/find?q=${enc(q)}`).then((r) => r.results),
  config: () => call<{ config: Config }>("/api/config").then((r) => r.config),
  putConfig: (patch: unknown) =>
    call<{ config: Config }>("/api/config", { method: "PUT", body: JSON.stringify(patch) }).then(
      (r) => r.config,
    ),
  identity: () => call<{ identity: Identity }>("/api/identity").then((r) => r.identity),
  licence: () => call<{ licence: Licence }>("/api/licence").then((r) => r.licence),
  /** Asks qualitylayer.dev again now: after a payment, or once the computer is online. */
  refreshLicence: () =>
    call<Record<string, unknown>>("/api/licence/refresh", { method: "POST", body: "{}" }).then(
      () => undefined,
    ),
  activateLicence,
  /** Keep this browser's session for 30 days instead of until it closes. */
  rememberBrowser: () =>
    call<Record<string, never>>("/api/session", {
      method: "POST",
      body: JSON.stringify({ remember: true }),
    }).then(() => undefined),
  subagents: () => call<{ agents: SubagentModels[] }>("/api/subagents").then((r) => r.agents),
  agentSetup: () => call<AgentSetupState>("/api/agents/setup"),
  agentHealth: () => call<{ agents: AgentHealth[] }>("/api/agents").then((r) => r.agents),
  checkAgents: (agent?: NativeAgent) =>
    call<{ agents: AgentHealth[] }>("/api/agents/check", {
      method: "POST",
      body: JSON.stringify(agent === undefined ? {} : { agent }),
    }).then((r) => r.agents),
  /** Waits for the sign-ins a check started, then gives every agent's row again. */
  agentSignIns: () => call<{ agents: AgentHealth[] }>("/api/agents/sign-in").then((r) => r.agents),
  /** Whether QualityLayer's skills, commands and turn-end hooks are in place for each agent. */
  agentIntegration: () =>
    call<{ integration: IntegrationHealth[] }>("/api/agents/integration").then(
      (r) => r.integration,
    ),
  /** Put QualityLayer's part of one agent back; what the person changed stays as it is. */
  repairAgent: (agent: NativeAgent) =>
    call<RepairReport>("/api/agents/repair", { method: "POST", body: JSON.stringify({ agent }) }),
  /** git and the GitHub CLI: whether each is there, its version, and who `gh` is signed in as. Kept five minutes. */
  tools: () => call<{ tools: ToolsStatus }>("/api/tools").then((r) => r.tools),
  /** Read git and `gh` afresh. */
  checkTools: () =>
    call<{ tools: ToolsStatus }>("/api/tools/check", { method: "POST", body: "{}" }).then(
      (r) => r.tools,
    ),
  /** What the agents used in a period (7 days, 30 days, this month) with the period before it. Reads when asked. */
  usage: (period: UsagePeriod) => call<Usage>(`/api/usage?period=${period}`),
  /** The agents running on this computer with the memory of each one's processes. Reads when asked. */
  agentSessions: () => call<SessionsView>("/api/agent-sessions"),
  /** The machines this computer's server reaches over ssh. A demo adapter has none and leaves this out. */
  machines: (signal?: AbortSignal) => readMachines(signal),
  /** Stop every idle agent; each outcome says whether it stopped and, if not, why. */
  stopIdle: () =>
    call<{ stopped: StopOutcome[] }>("/api/agent-sessions/stop-idle", {
      method: "POST",
      body: "{}",
    }).then((r) => r.stopped),
  /** What the QualityLayer home holds: measured when asked, never on a timer. */
  diskUse: () => call<DiskUse & { ok: true }>("/api/disk-use"),
  /** Show the QualityLayer home in the system's file manager. */
  revealHome: () =>
    call<Record<string, never>>("/api/disk-use/reveal", { method: "POST" }).then(() => undefined),
  /** The port the server listens on and the one it wanted: read when Settings › About opens, never on a timer. */
  serverPort: () =>
    call<ServerPortView & { ok: true }>("/api/server").then(({ ok: _ok, ...view }) => view),
  /** Start the server again on the setting's port; where it is now. The page that asked may lose its server. */
  restartServer: () =>
    call<{ ok: true; port: number; url: string; wanted: number }>("/api/server/restart", {
      method: "POST",
      body: "{}",
    }).then(({ port, url, wanted }) => ({ port, url, wanted })),
  /** The App's update as the desktop shell wrote it; nothing newer known without the shell. */
  update: () => call<UpdateInfo & { ok: true }>("/api/update"),
  /** Restart and update (`install`), Check now (`check`), Cancel the update (`cancel`) or Later: the shell reads the request. */
  updateAction: (action: "install" | "check" | "cancel" | "later") =>
    call<{ requested: string }>(`/api/update/${action}`, { method: "POST", body: "{}" }),
  /** Published GitHub release notes, with a local offline copy. */
  releases: () => call<{ releases: Release[] }>("/api/update/releases").then((r) => r.releases),
  /** The App and system details a report's GitHub issue carries, as the sheet shows them first. */
  feedbackPreview: (body: { page?: string; errors?: { count: number; kinds: string[] } }) =>
    call<{ diagnostics: Diagnostics }>("/api/issue/details", {
      method: "POST",
      body: JSON.stringify(body),
    }).then((r) => r.diagnostics),
}

/** A workflow instructions text with the `updated` (ms) of the file it came from. */
export type InstructionsText = { text: string; updated: number }
/** What a save answers: it went through, or the text changed elsewhere meanwhile and this is the current one. */
export type InstructionsOutcome = { saved: InstructionsText } | { conflict: InstructionsText }

type CandidateMethods = Pick<
  typeof api,
  | "reviewedCode"
  | "reviewCandidates"
  | "selectReviewCandidate"
  | "factoryGate"
  | "factoryRecover"
  | "factoryPublish"
  | "publishFacts"
  | "publishStep"
>

type OptionalProjectMethods = Pick<
  typeof api,
  | "exportFile"
  | "automations"
  | "projectFolder"
  | "projectFolders"
  | "pickProjectFolder"
  | "chooseProjectFolder"
  | "foundProjects"
  | "taskRecords"
  | "viewing"
>

type OptionalArtifactMethods = Pick<
  typeof api,
  | "artifactSource"
  | "artifactAnnotationStatus"
  | "artifactContext"
  | "upgradeArtifactAnnotations"
  | "artifactAnnotationUrl"
  | "artifactHistory"
  | "artifactProvenance"
  | "artifactRevision"
  | "artifactMutate"
>

type OptionalHostMethods = Pick<
  typeof api,
  | "agentHealth"
  | "checkAgents"
  | "agentSignIns"
  | "agentIntegration"
  | "repairAgent"
  | "usage"
  | "agentSessions"
  | "machines"
  | "stopIdle"
  | "diskUse"
  | "revealHome"
  | "serverPort"
  | "restartServer"
  | "tools"
  | "checkTools"
>

type OptionalApiMethods = OptionalProjectMethods & OptionalArtifactMethods & OptionalHostMethods

export type Api = Omit<typeof api, "memory" | keyof OptionalApiMethods | keyof CandidateMethods> &
  Partial<OptionalApiMethods & CandidateMethods> & {
    /** A source demo adapter that implements the current task-turn controls. */
    currentTurnLayout?: true
    /** A source demo's batch lets the person jump to another open member from the strip. */
    focusQuestion?: (id: string, question: string) => Promise<void>
    /** Where a machine's page is served: the demo's own page in another world; absent, this computer's port. */
    machinePage?: (machine: Machine) => string
    memory?: MemoryApi
    /** New chat's resume list; absent, the card reads this computer's agent history over HTTP. */
    agentHistory?: AgentHistoryApi
  }
