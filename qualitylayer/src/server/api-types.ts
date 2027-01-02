import type { AdoptedOriginal } from "../core/approved-basis.ts"
import type { CheckProgress } from "../core/check-progress.ts"
import type { Answers, GateMode, PlanHandover, PlanningLaunch } from "../core/config-values.ts"
import type { TaskFile } from "../core/docs/names.ts"
import type { EnvironmentView } from "../core/environment/state.ts"
import type { PageSurface } from "../core/factory/page-outline.ts"
import type { SuiteProgress } from "../core/factory-runtime/suite-progress.ts"
import type { Comment } from "../core/gate/comments.ts"
import type { PlanEdit } from "../core/gate/edit-told.ts"
import type { Changes } from "../core/git/changes.ts"
import type { OutsideLead, StepPlace } from "../core/handoff/outside.ts"
import type { StartRecord } from "../core/handoff/start-values.ts"
import type { Activity } from "../core/helpers.ts"
import type { LinkKind } from "../core/integrations/links.ts"
import type { Item, StepParts } from "../core/items.ts"
import type { LiveSignals } from "../core/live/liveness.ts"
import type { SaidLine } from "../core/live/said.ts"
import type { Need } from "../core/need/need.ts"
import type { NeedItem } from "../core/needs.ts"
import type { StepPage } from "../core/pages/detail.ts"
import type { LaneRow } from "../core/pages/lanes.ts"
import type { RequiredView } from "../core/required-lines.ts"
import type { AnswerRun } from "../core/review/answers.ts"
import type { LineFinding } from "../core/review/findings.ts"
import type { ChangesRequested } from "../core/review/notes.ts"
import type { ReviewOnlyRecord, ReviewStart } from "../core/review/review-only.ts"
import type { ReviewProgress } from "../core/review/review-only-progress.ts"
import type { ApproveChoices, PullRequestView } from "../core/review/summary.ts"
import type { WalkFile } from "../core/review/walkthrough.ts"
import type { CheckoutBusy } from "../core/run/checkout-busy.ts"
import type { Flow } from "../core/scaling.ts"
import type { TaskDesignView } from "../core/share/task-design.ts"
import type { ClosedPass } from "../core/ship/closing-record.ts"
import type { LandingState } from "../core/ship/landing.ts"
import type { PrText } from "../core/ship/pr-record.ts"
import type { PullRequestLife } from "../core/ship/pr-words.ts"
import type { ShippedFacts } from "../core/ship/shipped.ts"
import type { StopView } from "../core/stop/types.ts"
import type { Stage } from "../core/task/machine.ts"
import type { AnsweredQuestion, Heartbeat, Question } from "../core/task/question.ts"
import type { VerifyMode } from "../core/task/stages.ts"
import type { Session } from "../core/task/store.ts"
import type { Person } from "../core/team/people.ts"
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
}
export type TaskSummary = TaskFactoryIdentity & {
  /** The App's own: why the build's agent stopped early, while its session still takes a message. */
  stopped?: string
  prPolicy?: {
    draft?: boolean
    maxWords?: number
    firstPerson?: boolean
    noEmDash?: boolean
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
    /** The person asked for changes and has not said which. */
    unsaid?: true
  } | null
  session: Session | null
  checkout?: string
  helpers: (Pick<Activity, "id" | "line" | "at"> & Partial<Activity>)[]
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
  /** Once its Plan is approved: how many parts of a large change have shipped, by its card on the Board. */
  largeChange?: {
    shipped: number
    of: number
    /** The approved parts, by task id, whose pull request another part waits for. */
    holds?: string[]
  }
  /** An approved part of a large change that is no commit yet, and another part waits for it. */
  holdsPart?: true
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
    /** Its agent works alone: nothing is approved or published, and it ends as done. */
    background?: true
    stageId?: string
    stageLabel?: string
    /** The stage it ended with, once none runs. */
    lastStage?: string | undefined
    surface?: StageSurface
    /** Why the agent took this factory (`task start --why`). */
    why?: string
    /** The person's decision the run waits on at a gate its stage's own page takes. */
    gate?: { id: string; kind: "approve" | "publish" | "choice"; prompt: string }
  }
}

export type LiveReport = {
  signals: LiveSignals | null
  backgroundRunning?: boolean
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
  added?: { stage: string; reason: string }[]
}

export type ImplementOption = {
  agent: string
  name: string
  prompt: string
  advice: string
}

export type ImplementStart = {
  agents: ImplementOption[]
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
  /** What the agent last said while it builds, oldest first. */
  taskProgress?: { lines: SaidLine[] }
  verifyActivity?: VerifyActivity
  required?: RequiredView
  changedFiles?: string[] | null
  findings?: LineFinding[]
  flow: Flow | null
  implementStart: ImplementStart | null
  checkoutBusy?: CheckoutBusy | null
  docs: DocEntry[]
  comments: Comment[]
  events: Record<string, unknown>[]
  /** What Create pull request offers as its description, made from the task's records. */
  prDescription: string | null
  /** The title it offers: the result page's headline, else the task's. */
  prTitle?: string
  /** The title and description as they stand on GitHub; absent before a pull request was read there. */
  prText?: PrText
  showMe: { name: string; title: string }[]
  evidence: string[]
  records?: string[]
  agents?: string[]
  support?: { context: "written" | "missing"; assets: string[] }
  /** The task's pull request as GitHub last said it stands; null without one. */
  pr: PullRequestView | null
  reviewApproval?: ApproveChoices
  changesRequested?: ChangesRequested | null
  shipped?: ShippedFacts | null
  me: Person
  items?: Item[]
  parts?: StepParts
  question?: Question | null
  batch?: BatchStrip | null
  answeredQuestions?: AnsweredQuestion[]
  questionWait?: Heartbeat | null
  pages?: StepPage[]
  /** Each stage that ends in the person's decision, by stage id (or step without a factory). */
  stops?: Record<string, StopView>
  verifyLanes?: LaneRow[]
  /** Additive v16 factory run state and projected component sections (absent on v15 tasks). */
  factoryRun?: ResolvedFactoryRun | null
  /** Its failed checks and reviews that the agent settled with a reason, as `<attempt>/<step>`. */
  settledRecords?: readonly string[]
  /** The check suite at work now, check by check; absent while none runs. */
  suiteProgress?: SuiteProgress
  /** The checks and reviews of the stage at work that have nothing to do on this change. */
  notDue?: readonly string[]
  /** Those of its checks that passed in an earlier stage on the code as it is. */
  passedBefore?: readonly string[]
  /** The running product, where the task's factory declares one and it was started. */
  environment?: EnvironmentView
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
}

export type CommentsBody = { doc?: unknown; comments?: unknown }
