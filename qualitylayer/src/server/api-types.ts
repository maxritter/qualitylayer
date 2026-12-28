import type { AdoptedOriginal } from "../core/approved-basis.ts"
import type { CheckProgress } from "../core/check-progress.ts"
import type { Checklist } from "../core/checklist.ts"
import type { Answers, GateMode, PlanHandover, PlanningLaunch } from "../core/config-values.ts"
import type { TaskFile } from "../core/docs/names.ts"
import type { PageSurface } from "../core/factory/page-outline.ts"
import type { SuiteProgress } from "../core/factory-runtime/suite-progress.ts"
import type { Comment } from "../core/gate/comments.ts"
import type { PlanEdit } from "../core/gate/edit-told.ts"
import type { Changes } from "../core/git/changes.ts"
import type { OutsideLead, StepPlace } from "../core/handoff/outside.ts"
import type { StartRecord } from "../core/handoff/start-values.ts"
import type { Activity, BuildLine } from "../core/helpers.ts"
import type { LinkKind } from "../core/integrations/links.ts"
import type { DecidedElsewhere, Item, StepChecks, StepParts } from "../core/items.ts"
import type { LiveSignals } from "../core/live/liveness.ts"
import type { BuildProgress, ProgressWords } from "../core/live/progress.ts"
import type { Need } from "../core/need/need.ts"
import type { NeedItem } from "../core/needs.ts"
import type { StepPage } from "../core/pages/detail.ts"
import type { LaneRow } from "../core/pages/lanes.ts"
import type { QualityRow } from "../core/polish.ts"
import type { RequiredView } from "../core/required-lines.ts"
import type { AnswerRun } from "../core/review/answers.ts"
import type { reviewChangesOf } from "../core/review/detail.ts"
import type { AnotherRun, LineFinding } from "../core/review/findings.ts"
import type { ChangesRequested } from "../core/review/notes.ts"
import type { ReviewOnlyRecord, ReviewStart } from "../core/review/review-only.ts"
import type { ReviewProgress } from "../core/review/review-only-progress.ts"
import type { ApproveChoices, ReviewDetail } from "../core/review/summary.ts"
import type { WalkFile } from "../core/review/walkthrough.ts"
import type { CheckoutBusy } from "../core/run/checkout-busy.ts"
import type { Flow } from "../core/scaling.ts"
import type { TaskDesignView } from "../core/share/task-design.ts"
import type { ClosedPass } from "../core/ship/closing-record.ts"
import type { LandingState } from "../core/ship/landing.ts"
import type { PullRequestLife } from "../core/ship/pr-life.ts"
import type { PrText } from "../core/ship/pr-record.ts"
import type { ShippedFacts } from "../core/ship/shipped.ts"
import type { StopView } from "../core/stop/types.ts"
import type { Stage } from "../core/task/machine.ts"
import type { AnsweredQuestion, Heartbeat, Question } from "../core/task/question.ts"
import type { VerifyMode } from "../core/task/stages.ts"
import type { Session } from "../core/task/store.ts"
import type { Intake } from "../core/task-flow.ts"
import type { Person } from "../core/team/people.ts"
import type { Timeline } from "../core/timeline.ts"
import type { VerifyActivity } from "../core/verify-activity.ts"
import type {
  ComponentSectionView,
  ResolvedFactoryRun,
  StageSurface,
} from "../factory-contracts.ts"
import type { BatchStrip } from "../interaction/contracts.ts"

export type { TaskFile }

export type Project = {
  id: string
  name: string
  paths: string[]
  lastSeen: number
  commonDir?: string
}

export type TaskFactoryIdentity = {
  factoryId?: string | null
  displayName?: string
  source?: string | null
  stageCount?: number | null
  runId?: string | null
  pinDigest?: string | null
  isClassic?: boolean
  isDefaultStandard?: boolean
}
export type TaskSummary = TaskFactoryIdentity & {
  /** The App's own: why the build's agent stopped early, while its session still takes a message. */
  stopped?: string
  prPolicy?: {
    draft?: boolean
    maxWords?: number
    firstPerson?: boolean
    noEmDash?: boolean
    requireReviewers?: boolean
  }
  start?: {
    where: StartRecord["where"]
    agent?: StartRecord["agent"]
    at?: number
    compact?: boolean
    route?: boolean
  }
  original?: AdoptedOriginal
  earlier?: true
  answers: Answers
  approvals?: Answers
  gateMode?: GateMode
  planHandover?: PlanHandover
  ticket?: { kind: LinkKind; label: string; url: string }
  id: string
  files: TaskFile[]
  verifyMode: VerifyMode | null
  project: string
  projectName: string
  slug: string
  title: string
  request?: string
  type: string
  overrides: string[]
  stage: Stage
  iterations: number
  created: number
  dir: string
  gate: {
    id?: string
    revision?: string
    targets?: string[]
    target: string
    opened: number
    decision: string
    settled: boolean
    decided?: number
    by?: string
    asked?: string
    outside?: { via: "github"; url: string; login: string }
    approvedOn?: string
    approvedDuring?: string
    locked?: string | null
    /** The Plan's gate is open while its file still holds only the template. */
    unwritten?: true
    folding?: number
    /** The person's edit of the Plan's page that the planner has yet to take into its text. */
    edited?: PlanEdit
    reviewedBefore?: true
    reviewInputUnknown?: true
    round?: number
  } | null
  session: Session | null
  checkout?: string
  progress: { total: number; checked: number; slices: number } | null
  helpers: (Pick<Activity, "id" | "line" | "at"> & Partial<Activity>)[]
  reviewFix?: "fix" | "judge"
  archived: boolean
  archivedAt?: number
  branch: string | null
  action: "review" | "implement" | "final" | null
  waitingSince: number | null
  /**
   * The stop the task stands at is open since then and its page is missing or older than the code, while
   * an agent is at work: the person is called once it stands (core/stop/drawing.ts).
   */
  pageDue?: { since: number }
  pendingWake?: {
    count: number
    since: number
    trigger: string
    /** The person asked to be told more: the agent has something to do while questions stay open. */
    more?: true
    error?: string
  }
  closing: {
    shipped: string | null
    slices: number
    firstPass: boolean
    touched: string[]
    how?: string
    pass?: ClosedPass
  } | null
  pullRequest?: PullRequestLife
  landing?: LandingState | null
  openItems?: number
  /** The questions the person owes now (core/task/questions-owed.ts). */
  questionsOpen?: number
  /** A review task whose review is saved: it waits for the person while its agent does not work. */
  reviewReady?: true
  batch?: BatchStrip | null
  needs?: NeedItem[]
  handedBack?: { reason: string; prompt: string; words: string }
  live?: LiveReport
  /** Additive v16 factory summary projection (absent on v15 tasks). */
  factory?: TaskFactoryIdentity & {
    id: string
    name: string
    runId: string
    /** A review reads someone's pull request and ships nothing of its own. */
    kind?: ResolvedFactoryRun["pinnedSpec"]["kind"]
    stageId?: string
    stageLabel?: string
    surface?: StageSurface
    /** The person's decision the run waits on at a gate its stage's own page takes. */
    gate?: { id: string; kind: "approve" | "publish" | "choice"; prompt: string }
  }
}

export type LiveReport = {
  signals: LiveSignals | null
  backgroundRunning?: boolean
  progress: (BuildProgress & { words: ProgressWords }) | null
  needs: Need[]
  refusal: { lead: string; words: string; count: number; at: number; since: number } | null
  question: {
    number: number
    text: string
    ahead: number | null
    gate: string | null
    settles?: string[]
    front: boolean
    stopped: number | null
    looking?: boolean
  } | null
}

export type DocEntry = {
  name: string
  label: string
  exists: boolean
  status: string
  approved: boolean
  runtimeRecord?: { id: "annotations-v1"; scope: "task" | "artifact"; file?: string }
  added?: { stage: string; reason: string }[]
}

export type SliceView = {
  n: number
  title: string
  validation: string
  tasks: { id: string; title: string; checked: boolean }[]
}

export type BuildSlice = SliceView

export type ImplementOption = {
  agent: string
  name: string
  prompt: string
  advice: string
}

export type ImplementStart = {
  slices: number
  tasks: number
  agents: ImplementOption[]
  flowLine: string
}

/** One `## Title (block: ref)` of a page, with the data the agent wrote in that section. */
export type PageBlockView = { surface: PageSurface; title: string; view: ComponentSectionView }

export type TaskDetail = TaskSummary & {
  /** A review-only task: what it checks, and the review once saved (null while it runs). */
  /** A review task: what it reviews, its saved record, and while it runs how far it is. */
  reviewOnly?: {
    start: ReviewStart | null
    record: ReviewOnlyRecord | null
    progress?: ReviewProgress
  }
  /** The page somebody shared that this task builds from. */
  sharedDesign?: TaskDesignView
  planningStart?: PlanningLaunch | null
  outside?: OutsideLead
  planned?: StepPlace
  built?: StepPlace
  answering?: {
    helper: AnswerRun["helper"] | null
    waiting?: number
    since?: number
  } | null
  viewingEligible?: boolean
  checkProgress?: CheckProgress[]
  taskProgress?: BuildLine | null
  reusedChecks?: string[]
  verifyActivity?: VerifyActivity
  required?: RequiredView
  reviewEvidence?: { current: boolean; currentCode: string; checkedCode: string | null }
  slices: BuildSlice[]
  timeline: Timeline | null
  changedFiles?: string[] | null
  checkedChange?: { head: string; files: number }
  findings?: LineFinding[]
  anotherReviews?: Omit<AnotherRun, "findings" | "pid">[]
  buildLog: { deviations: string } | null
  quality: QualityRow[]
  checklist?: Checklist | null
  flow: Flow | null
  intake?: Intake | null
  implementStart: ImplementStart | null
  checkoutBusy?: CheckoutBusy | null
  docs: DocEntry[]
  comments: Comment[]
  events: Record<string, unknown>[]
  /** What Create pull request offers as its description, made from the task's records. */
  prDescription: string | null
  /** The title and description as they stand on GitHub; absent before a pull request was read there. */
  prText?: PrText
  verification: {
    n: number
    result: string | null
    judge: string | null
    verdicts: { verdict: string; kind: string; subject: string; text: string }[]
  }[]
  showMe: { name: string; title: string }[]
  evidence: string[]
  records?: string[]
  agents?: string[]
  support?: { context: "written" | "missing"; assets: string[] }
  review: ReviewDetail | null
  reviewApproval?: ApproveChoices
  changesRequested?: ChangesRequested | null
  shipped?: ShippedFacts | null
  me: Person
  items?: Item[]
  parts?: StepParts
  checked?: StepChecks
  question?: Question | null
  batch?: BatchStrip | null
  answeredQuestions?: AnsweredQuestion[]
  questionWait?: Heartbeat | null
  planDiff?: string
  decidedElsewhere?: DecidedElsewhere
  pages?: StepPage[]
  /** Each stage that ends in the person's decision, by stage id (or step without a factory). */
  stops?: Record<string, StopView>
  verifyLanes?: LaneRow[]
  /** Additive v16 factory run state and projected component sections (absent on v15 tasks). */
  factoryRun?: ResolvedFactoryRun | null
  /** The check suite at work now, check by check; absent while none runs. */
  suiteProgress?: SuiteProgress
  componentSections?: readonly ComponentSectionView[]
  /** The building blocks the task's own pages draw sections with; absent without such a page. */
  pageBlocks?: readonly PageBlockView[]
}

export type Evidence =
  | { name: string; kind: "image"; type: string; base64: string }
  | { name: string; kind: "text"; text: string }

export type TaskChanges = Omit<Changes, "files"> & {
  files: (Omit<Changes["files"][number], "additions" | "deletions"> &
    Pick<WalkFile, "parts" | "current" | "stamp" | "additions" | "deletions">)[]
  review?: Awaited<ReturnType<typeof reviewChangesOf>>
}

export type CommentsBody = { doc?: unknown; comments?: unknown }

export type HomeQuestion = {
  project: { id: string; name: string }
  question: Question | null
  questionWait: Heartbeat | null
  answeredQuestions: AnsweredQuestion[]
}
