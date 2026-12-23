// The review's parts, which Standard's page and a factory's own page both draw from the same records:
// Why, the code, the Diagrams, the Interface as built, Done means as it ran and the checks as they ended.

import {
  BadgeCheckIcon,
  ClipboardCheckIcon,
  CodeIcon,
  ImageIcon,
  LightbulbIcon,
  type LucideIcon,
  WorkflowIcon,
} from "lucide-react"
import type { ReactNode } from "react"
import type { Walkthrough } from "../../../core/review/walkthrough.ts"
import type { Api, TaskDetail } from "../../api.ts"
import type { Query } from "../../hooks.ts"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
import { SummaryPart } from "../../step-page/bands/SummaryPart.tsx"
import { CommentBlock } from "../../step-page/DocMarkdown.tsx"
import type { StepLive } from "../../step-page/live.ts"
import type { OutlinePart } from "../../step-page/page/OutlinePage.tsx"
import { sectionId } from "../../step-page/sections.ts"
import type { Mode, StepState } from "../../step-page/state.ts"
import { IconFold } from "../implement/heads.tsx"
import { NoStepNote } from "../NoStepNote.tsx"
import { PageSection } from "../PageSection.tsx"
import { RunKindMark } from "../plan/Pictures.tsx"
import { runKindsOf } from "../plan/plan-model.ts"
import { VerifyBoard } from "./Board.tsx"
import { CodeRow } from "./CodeRow.tsx"
import { settledWords, type verifyView } from "./progress.ts"
import type { ReviewRecord } from "./record.ts"
import { AcceptanceTabs, ChangedTabs, ScreenTabs } from "./Sections.tsx"

const mark = (Icon: LucideIcon) => <Icon className="size-3.5" aria-hidden="true" />

export function WhyPart({
  title,
  why,
  live,
}: {
  title: string
  why: string
  live: StepLive | undefined
}) {
  return (
    <SummaryPart
      title={title}
      icon={LightbulbIcon}
      summary={
        <CommentBlock raw={why} live={live}>
          <p>
            <InlineMarkdown text={why} />
          </p>
        </CommentBlock>
      }
    />
  )
}

export function CodePart({
  title,
  taskId,
  view,
}: {
  title: string
  taskId: string
  view: Query<Walkthrough | null>
}) {
  return (
    <PageSection title={title} icon={mark(CodeIcon)}>
      <CodeRow taskId={taskId} view={view} />
    </PageSection>
  )
}

type Where = { state: StepState; mode: Mode; live: StepLive | undefined }

export function DiagramsPart({
  title,
  diagrams,
  ...where
}: { title: string; diagrams: ReviewRecord["diagrams"] } & Where) {
  return (
    <PageSection title={title} icon={mark(WorkflowIcon)}>
      <ChangedTabs diagrams={diagrams} {...where} />
    </PageSection>
  )
}

export function InterfacePart({
  title,
  screens,
  taskId,
  onReload,
  live,
}: {
  title: string
  screens: NonNullable<Walkthrough["screens"]>
  /** Absent where the page cannot change anything. */
  taskId: string | undefined
  onReload: (() => void) | undefined
  live: StepLive | undefined
}) {
  return (
    <PageSection title={title} icon={mark(ImageIcon)}>
      <ScreenTabs
        screens={screens}
        loadEvidence={live?.loadEvidence}
        onOpen={live?.openArtifact}
        taskId={taskId}
        onReload={onReload}
      />
    </PageSection>
  )
}

type Proof = {
  acceptance: Walkthrough["acceptance"]
  points: number
  passed: number
  task: Pick<TaskDetail, "id" | "type" | "checkout">
  api: Api | undefined
  live: StepLive | undefined
}

export function DoneMeansPart({
  title,
  acceptance,
  points,
  passed,
  task,
  api,
  live,
}: { title: string } & Proof) {
  if (acceptance.steps.length === 0)
    return (
      <PageSection title={title} icon={mark(BadgeCheckIcon)}>
        <NoStepNote>
          {points > 0
            ? "The Plan has no Done means step: its points were read, and nothing was run to prove them."
            : "The Plan has no Done means step, so nothing proves what this change does."}
        </NoStepNote>
      </PageSection>
    )
  // One run can mix scripted steps and real sessions: the heading never names one mode for both.
  const kinds = runKindsOf(acceptance)
  return (
    <PageSection
      title={title}
      icon={mark(BadgeCheckIcon)}
      action={<RunKindMark lead="proven in a" kind={kinds?.kind ?? null} other={kinds?.other} />}
    >
      <AcceptanceTabs
        acceptance={acceptance}
        pointsProven={points > 0 && passed === points}
        bug={task.type === "bugfix"}
        loadEvidence={live?.loadEvidence}
        api={api}
        taskId={task.id}
        checkout={task.checkout}
      />
    </PageSection>
  )
}

export type ChecksView = Pick<ReturnType<typeof verifyView>, "stages" | "roundWords" | "phase"> & {
  receipt?: Parameters<typeof VerifyBoard>[0]["receipt"]
}

export const anyCheckOf = (view: ChecksView): boolean =>
  view.stages.some((stage) => stage.checks.length > 0)

/** `beside` the factory's own checks, which have folds of their own, these are the final ones. */
export function ChecksFold({
  title,
  view,
  beside,
}: {
  title: string
  view: ChecksView
  beside: boolean
}) {
  return (
    <IconFold
      id={sectionId(title)}
      title={beside && title === "Checks" ? "Final checks" : title}
      icon={ClipboardCheckIcon}
      count={view.stages.length}
      takeaway={[view.roundWords, view.phase === "verified" ? settledWords(view.stages) : ""]
        .filter((part) => part !== "")
        .join(" · ")}
    >
      <VerifyBoard stages={view.stages} receipt={view.receipt} drift />
    </IconFold>
  )
}

/** The parts by id, under the title a factory's page may give them; Standard's page takes its own. */
export function verifyParts({
  why,
  code,
  diagrams,
  screens,
  acceptance,
  checks,
  besideChecks = false,
  onReload,
  screensTask,
  state,
  mode,
  ...proof
}: {
  why: string
  /** Null once merged: the code stays in the pull request. */
  code: Query<Walkthrough | null> | null
  diagrams: ReviewRecord["diagrams"]
  screens: NonNullable<Walkthrough["screens"]>
  acceptance: Walkthrough["acceptance"] | undefined
  checks: ChecksView
  besideChecks?: boolean
  onReload: (() => void) | undefined
  screensTask: string | undefined
  state: StepState
  mode: Mode
} & Omit<Proof, "acceptance">) {
  const { live, task } = proof
  const drawn: Record<string, (title: string) => ReactNode> = {
    why: (title) => (why === "" ? null : <WhyPart title={title} why={why} live={live} />),
    code: (title) =>
      code === null ? null : <CodePart title={title} taskId={task.id} view={code} />,
    diagrams: (title) =>
      diagrams.length === 0 ? null : (
        <DiagramsPart title={title} diagrams={diagrams} state={state} mode={mode} live={live} />
      ),
    interface: (title) =>
      screens.length === 0 ? null : (
        <InterfacePart
          title={title}
          screens={screens}
          taskId={screensTask}
          onReload={onReload}
          live={live}
        />
      ),
    "done means": (title) =>
      acceptance === undefined ? null : (
        <DoneMeansPart title={title} acceptance={acceptance} {...proof} />
      ),
    checks: (title) =>
      anyCheckOf(checks) ? <ChecksFold title={title} view={checks} beside={besideChecks} /> : null,
  }
  return (id: string, title: string): OutlinePart | null => {
    const node = drawn[id]?.(title) ?? null
    return node === null ? null : { node, fold: id === "checks" }
  }
}
