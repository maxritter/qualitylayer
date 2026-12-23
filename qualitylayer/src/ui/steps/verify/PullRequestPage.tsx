// The pull request as a readable page (Workflow model: verify.html, Pull request): what changed and why
// in the reviewer's own text, with its diagrams and screens, then each Done means with its evidence,
// then the checks and comments. It reads the same before the pull request exists (what will be sent),
// while it is open and after the merge. A section a person rewrote is shown as they wrote it.

import {
  BadgeCheckIcon,
  CopyIcon,
  ExternalLinkIcon,
  FileTextIcon,
  GitMergeIcon,
  GitPullRequestClosedIcon,
  GitPullRequestDraftIcon,
  GitPullRequestIcon,
  ImageIcon,
  LightbulbIcon,
  ListChecksIcon,
  type LucideIcon,
  MessagesSquareIcon,
  MonitorIcon,
  WorkflowIcon,
} from "lucide-react"
import { type ReactNode, useLayoutEffect, useMemo, useRef } from "react"
import { stepsProven } from "../../../core/proof-words.ts"
import type { Walkthrough } from "../../../core/review/walkthrough.ts"
import { isWaiting, type PullRequestLife, statsWords } from "../../../core/ship/pr-words.ts"
import type { Api, TaskDetail } from "../../api.ts"
import { Bands } from "../../step-page/bands/Bands.tsx"
import { DocMarkdown } from "../../step-page/DocMarkdown.tsx"
import { occurrenceKey } from "../../step-page/doc-markdown-parse.ts"
import { stepDocumentOrPending } from "../../step-page/document.ts"
import type { StepLive } from "../../step-page/live.ts"
import { useSelectionMark } from "../../step-page/StepPage.tsx"
import { type StepState, stepState } from "../../step-page/state.ts"
import { PullRequestTurn } from "../../turn/PullRequestTurn.tsx"
import { NoStepNote } from "../NoStepNote.tsx"
import { PageSection } from "../PageSection.tsx"
import { forgeNameOf, PullRequestActivity } from "./PullRequestCard.tsx"
import { type PrSection, pullRequestSections, pullRequestText } from "./pull-request-view.ts"
import { diagramsOf } from "./record.ts"
import { AcceptanceTabs, ChangedTabs, ScreenTabs } from "./Sections.tsx"
import { useWalkthrough } from "./use-walkthrough.ts"

const ICONS: Record<string, LucideIcon> = {
  Why: LightbulbIcon,
  "What changed": ListChecksIcon,
  Diagrams: WorkflowIcon,
  Interface: ImageIcon,
  "How it was proven": BadgeCheckIcon,
}

const STANDS = {
  none: { icon: GitPullRequestDraftIcon, words: "Not sent yet" },
  opening: { icon: GitPullRequestIcon, words: "Opening" },
  open: { icon: GitPullRequestIcon, words: "Open" },
  merged: { icon: GitMergeIcon, words: "Merged" },
  closed: { icon: GitPullRequestClosedIcon, words: "Closed" },
} as const

const standOf = (life: PullRequestLife | undefined): keyof typeof STANDS => {
  if (life === undefined) return "none"
  return life.state === "open" && life.url === "" ? "opening" : life.state
}

/** The pictures and outputs are on this computer only: whoever reads it on the web has the words. */
const StaysHere = ({ what }: { what: string }) => (
  <span
    className="prp-here"
    title="The reviewer reads the words. The files behind them stay on this computer."
  >
    <MonitorIcon aria-hidden="true" />
    {what} only here
  </span>
)

/** "feat/usage-billing → main · 11 commits · 64 files · +1,204 −388" */
function routeLine(
  task: TaskDetail,
  life: PullRequestLife | undefined,
  walk: Walkthrough | null,
): string {
  const branch = life?.branch || walk?.ship.branch || task.branch
  const base = life?.base || walk?.ship.base
  const route = [...new Set([branch, base].filter(Boolean))].join(" → ")
  const totals = walk?.totals
  const counted =
    totals === undefined || totals.additions === null || totals.deletions === null
      ? null
      : {
          commits: totals.commits,
          files: totals.files,
          additions: totals.additions,
          deletions: totals.deletions,
        }
  return [route, statsWords(life?.stats ?? counted)].filter(Boolean).join(" · ")
}

/** What the text says over its points: the commit they were checked on, when the code moved since. */
function proofLeadOf(text: string): ReactNode {
  const lead = text.startsWith("- ") ? "" : (text.split("\n\n")[0] ?? "")
  return lead === "" ? null : <p className="rvw-cap">{lead}</p>
}

/** What the records show for a section made from them; null draws the section's own words. */
function recordedPart(opts: {
  section: PrSection
  walk: Walkthrough | null
  task: TaskDetail
  state: StepState
  live: StepLive
  api: Api
}): { body: ReactNode; here?: "Pictures" | "Evidence" } | null {
  const { section, walk, task, state, live, api } = opts
  if (!section.recorded) return null
  if (section.heading === "Diagrams") {
    const diagrams = diagramsOf(section.text)
    return diagrams.length === 0
      ? null
      : { body: <ChangedTabs diagrams={diagrams} state={state} mode="live" live={live} /> }
  }
  if (section.heading === "Interface" && (walk?.screens?.length ?? 0) > 0)
    return {
      here: "Pictures",
      body: (
        <ScreenTabs
          screens={walk?.screens ?? []}
          loadEvidence={live.loadEvidence}
          onOpen={live.openArtifact}
        />
      ),
    }
  // The text names only proven points: with one still open, the rows would say more than the reviewer reads.
  if (
    section.heading === "How it was proven" &&
    walk &&
    stepsProven(walk.acceptance, walk.acceptance.steps)
  )
    return {
      here: "Evidence",
      body: (
        <>
          {proofLeadOf(section.text)}
          <AcceptanceTabs
            acceptance={walk.acceptance}
            pointsProven
            bug={task.type === "bugfix"}
            loadEvidence={live.loadEvidence}
            api={api}
            taskId={task.id}
            checkout={task.checkout}
          />
        </>
      ),
    }
  return null
}

function PageActions({
  life,
  body,
  live,
}: {
  life: PullRequestLife | undefined
  body: string
  live: StepLive
}) {
  const stand = STANDS[standOf(life)]
  return (
    <>
      <span
        className="bd-read prp-stand"
        data-state={standOf(life)}
        data-testid="pull-request-stand"
      >
        <stand.icon aria-hidden="true" />
        {stand.words}
      </span>
      {body !== "" ? (
        <button
          type="button"
          className="q-btn sm"
          onClick={() => live.copy(body, "Copied the description")}
        >
          <CopyIcon className="size-3.5" aria-hidden="true" />
          Copy text
        </button>
      ) : null}
      {life !== undefined && life.url !== "" ? (
        <a className="q-btn sm" href={life.url} target="_blank" rel="noreferrer">
          <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
          Open on {forgeNameOf(life.url)}
        </a>
      ) : null}
    </>
  )
}

export function PullRequestPage({
  task,
  api,
  live,
  reload,
}: {
  task: TaskDetail
  api: Api
  live: StepLive
  reload: () => void
}) {
  const life = task.pullRequest
  const { title, body } = pullRequestText(task)
  const sections = useMemo(() => pullRequestSections(task), [task])
  const keys = new Map<string, number>()
  const state = stepState(task, stepDocumentOrPending(task, "verify"), { mode: "live" })
  const view = useWalkthrough(api, task.id, JSON.stringify([body, task.gate?.revision]))
  const root = useRef<HTMLDivElement | null>(null)
  useSelectionMark(root, state.closed ? undefined : live)
  // It shares the column with Verify: opened from the middle of that page, it still starts at its title.
  useLayoutEffect(() => {
    root.current?.closest("[data-scroll-root]")?.scrollTo({ top: 0 })
  }, [])
  const waits = life !== undefined && life.state === "open" && isWaiting(life.waiting)
  return (
    <div
      className="sp-page review-final"
      data-testid="pull-request-page"
      data-state={standOf(life)}
      ref={root}
    >
      <Bands
        gist={{
          title: (
            <>
              <GitPullRequestIcon className="bd-title-icon" aria-hidden="true" />
              {title}
              {life !== undefined && life.number !== null ? (
                <span className="prp-number"> #{life.number}</span>
              ) : null}
            </>
          ),
          actions: <PageActions life={life} body={body} live={live} />,
          meta: routeLine(task, life, view.data),
        }}
        core={
          <>
            {sections.length === 0 ? (
              <NoStepNote>This pull request has no description.</NoStepNote>
            ) : null}
            {sections.map((section) => {
              const drawn = recordedPart({ section, walk: view.data, task, state, live, api })
              const words = (
                <DocMarkdown markdown={section.text} state={state} first={false} live={live} />
              )
              // Someone may write one heading twice.
              const key = occurrenceKey(section.heading, keys)
              if (section.heading === "") return <div key={key}>{words}</div>
              const Icon = ICONS[section.heading] ?? FileTextIcon
              return (
                <PageSection
                  key={key}
                  title={section.heading}
                  icon={<Icon className="size-3.5" aria-hidden="true" />}
                  {...(drawn?.here ? { action: <StaysHere what={drawn.here} /> } : {})}
                >
                  {drawn?.body ?? words}
                </PageSection>
              )
            })}
            <PageSection
              title="Checks and comments"
              icon={<MessagesSquareIcon className="size-3.5" aria-hidden="true" />}
            >
              {life === undefined ? (
                <NoStepNote>They show here once the pull request is open.</NoStepNote>
              ) : (
                <>
                  {waits ? <PullRequestTurn task={task} api={api} reload={reload} /> : null}
                  <div className="pr-card" data-testid="pull-request-activity">
                    <PullRequestActivity life={life} taskId={task.id} api={api} reload={reload} />
                  </div>
                </>
              )}
            </PageSection>
          </>
        }
      />
    </div>
  )
}
