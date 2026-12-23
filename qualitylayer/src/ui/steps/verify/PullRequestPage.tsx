// The pull request as its reviewer reads it, opened from Files: the text, then its checks and
// comments. It reads the same before the pull request exists (what will be sent), while it is open and
// after the merge; its pictures stay on this computer, so the words stand alone here too.

import {
  CopyIcon,
  ExternalLinkIcon,
  FileTextIcon,
  GitMergeIcon,
  GitPullRequestClosedIcon,
  GitPullRequestDraftIcon,
  GitPullRequestIcon,
} from "lucide-react"
import { useLayoutEffect, useMemo, useRef } from "react"
import { type PullRequestLife, statsWords } from "../../../core/ship/pr-words.ts"
import type { Api, TaskDetail } from "../../api.ts"
import { DocReader } from "../../reader/DocReader.tsx"
import type { StepLive } from "../../step-page/live.ts"
import { useSelectionMark } from "../../step-page/step-page-hooks.ts"
import { NoStepNote } from "../NoStepNote.tsx"
import { PageSection } from "../PageSection.tsx"
import { StageFrame } from "../StageFrame.tsx"
import { forgeNameOf, PullRequestList } from "./PullRequestList.tsx"
import { pullRequestSections, pullRequestText } from "./pull-request-view.ts"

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

/** "feat/usage-billing → main · 11 commits · 64 files · +1,204 −388" */
function routeLine(task: TaskDetail, life: PullRequestLife | undefined): string {
  const branch = life?.branch || task.landing?.branch || task.branch
  const base = life?.base || task.landing?.base
  const route = [...new Set([branch, base].filter(Boolean))].join(" → ")
  return [route, statsWords(life?.stats)].filter(Boolean).join(" · ")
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
  const root = useRef<HTMLDivElement | null>(null)
  useSelectionMark(root, task.archived || task.stage === "shipped" ? undefined : live)
  // It shares the column with Verify: opened from the middle of that page, it still starts at its title.
  useLayoutEffect(() => {
    root.current?.closest("[data-scroll-root]")?.scrollTo({ top: 0 })
  }, [])
  return (
    <StageFrame
      testId="pull-request-page"
      rootRef={root}
      icon={GitPullRequestIcon}
      title={
        <>
          {title}
          {life !== undefined && life.number !== null ? (
            <span className="prp-number"> #{life.number}</span>
          ) : null}
        </>
      }
      meta={routeLine(task, life)}
      actions={<PageActions life={life} body={body} live={live} />}
    >
      {sections.length === 0 ? (
        <NoStepNote>This pull request has no description.</NoStepNote>
      ) : null}
      {sections.map(({ heading, text }, at) => {
        // Someone may write one heading twice.
        const key = `${at}:${heading}`
        const words = (
          <div key={key} className="stop-document">
            <DocReader
              bare
              unfolded
              markdown={text}
              theme={live.theme}
              loadArtifact={live.loadArtifact}
            />
          </div>
        )
        return heading === "" ? (
          words
        ) : (
          <PageSection
            key={key}
            title={heading}
            icon={<FileTextIcon className="size-3.5" aria-hidden="true" />}
          >
            {words}
          </PageSection>
        )
      })}
      {life === undefined ? (
        <NoStepNote>Checks and comments show here once the pull request is open.</NoStepNote>
      ) : (
        <PullRequestList task={task} api={api} reload={reload} />
      )}
    </StageFrame>
  )
}
